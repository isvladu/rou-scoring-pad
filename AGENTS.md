# Scoring Pad

Guidance for AI coding agents (Claude Code, Codex) working in this repository.

PWA scoring pad for four tabletop games: **Rentz**, **Whist Românesc**, **Phase 10**, and **Remi** (Romanian Rummy). Mobile-first React app, local-first (one IndexedDB per game), fully offline once installed, with JSON export/import. The repo is still named `rentz-scoring-app` from when Rentz was the only game.

The app records results and computes scores. It does not simulate play: cards, melds and trick-taking are trusted to the players.

## Architecture invariants

- **All code identifiers (enums, types, keys, filenames, persisted JSON fields) are English.** Romanian appears only in the `ro.json` locale files. Established game terms such as `rentz`, `remi` and `joly` are used as-is.
- **Domain code is pure.** Everything in `src/games/<gameId>/domain/` takes inputs and returns values: no DOM, storage, randomness, or i18n. This is what lets the test suite act as the spec.
- **The UI never computes scores.** Screens and live previews call the game's `computeRoundScores` (Rentz, Whist) or `computeHandScores` (Phase 10, Remi).
- **Validation returns structured error codes** (`{ code, ...params }`), never display text. The UI translates them.
- **Storage goes through each game's `storage/gamesRepo.ts`**, built on `createGamesRepo` in `src/core/storage/`. Only `storage/db.ts` opens the database.
- **`src/core/` stays game-agnostic, and games never import from each other.** The one exception is `src/core/storage/unifiedExportImport.ts`, which loads each game's adapter by dynamic `import()`.
- **Each game is a lazy chunk.** `App.tsx` loads it with `React.lazy`; keep static imports from `src/games/` out of `App.tsx`, the landing screen, and `core/`.
- **Derive state from history where possible.** Dealer, rotation, Whist streaks and Phase 10's current phase are computed from the recorded rounds/hands, so undo stays correct with no extra bookkeeping.

## Where things live

```
src/
  App.tsx                     ← top-level router, one lazy route per game
  ui/screens/HomeScreen.tsx   ← landing: game tiles, Export all / Import
  core/                       ← shared components, storage helpers, i18n setup, Player type
  games/<gameId>/             ← rentz | whist | phase10 | remi
    config/scoringDefaults.ts ← single source of truth for default point values
    domain/                   ← types, scoring, validation, plus game-specific rules
    storage/                  ← db (name + migrations), gamesRepo, exportImport (Zod), adapter
    state/gameStore.ts        ← Zustand store for the active game
    i18n/                     ← en.json + ro.json for this game's namespace
    ui/                       ← screens/ and game-specific components/
    index.tsx                 ← sub-router + i18n namespace registration
tests/core/, tests/games/<gameId>/
docs/specs/                   ← original design specs, one per game
```

`docs/specs/` gives background on rules and terminology, but predates parts of the implementation (it still describes Whist trump, 4–6 player Whist, and routes that were never built). Where a spec disagrees with the code, the code, its tests and this file win.

## Game rules

Treat these as authoritative. They describe the variants this app models; do not substitute textbook rules.

| Game     | Players | Unit of play | Best total | Ends when                                               |
| -------- | ------- | ------------ | ---------- | ------------------------------------------------------- |
| Rentz    | 3–6     | round        | highest    | `players × 8` rounds played                             |
| Whist    | 3–6     | round        | highest    | `3 × players + 12` rounds played                        |
| Phase 10 | 2–6     | hand         | **lowest** | a player who has cleared all 10 phases goes out         |
| Remi     | 2–4     | hand         | highest    | target score reached, or fixed hand count played        |

**Decks (Rentz and Whist)**: 24 cards (3p, 9→A), 32 (4p, 7→A), 40 (5p, 5→A), 48 (6p, 3→A).

**Picker and dealer (Rentz and Whist)**: the **picker** leads the round, `players[roundIndex % N]`, and is stored as `pickerId`. The **dealer** is always the seat immediately before the picker, and is derived rather than stored.

### Rentz

Always 8 tricks per hand. Each player picks each of the 8 contracts exactly once; the contract picker hides the ones the current picker has used.

| Contract id      | RO name                | Sign         | Scoring                                                       |
| ---------------- | ---------------------- | ------------ | ------------------------------------------------------------- |
| `noTricks`       | Levate                 | negative     | per trick taken                                               |
| `noDiamonds`     | Carouri                | negative     | per diamond taken; 6/8/10/12 in the deck for 3/4/5/6 players  |
| `noQueens`       | Dame                   | negative     | per queen taken; always 4                                     |
| `noKingOfHearts` | Popa de Cupă           | negative     | single taker gets the penalty                                 |
| `tenOfClubs`     | 10 de Treflă           | **positive** | single taker gets the bonus                                   |
| `totals`         | Totale                 | negative     | straight sum of the four negatives; no multiplier of its own  |
| `whist`          | Whist                  | positive     | per trick taken, **no bidding**; unrelated to the Whist game  |
| `rentz`          | Rentz                  | positive     | by finishing order only                                       |

**Rentz refusal**: when the picker selects Rentz, any other player may refuse. The flow is contract picker → `/rentz/game/:id/rentz-check` → round entry, or back to the picker if refused.

- A refusal commits no `Round`, so it does not use up the picker's Rentz slot. It is recorded in `Game.rentzRefusals`.
- House rule: a player needs **3 suit edges** (aces plus the lowest rank in the deck) for their first refusal in a game, then **4** for each later one. See `domain/rentzRefusals.ts`.
- The threshold is **display only**. The app cannot see cards, so Refuse always works.

**Blind ("pe nevăzute")**: the picker may declare blind before seeing their cards. `Round.blind` multiplies every player's score that round by `ScoringConfig.blindMultiplier`.

- Not available on the picker's last remaining contract. Enforced in `ContractPickerScreen` only, on purpose.
- Never available for the Rentz contract, which ranks finishing order rather than card play. Enforced in the UI and in the store's `commitRound`, via `canBeBlind`.

### Whist Românesc

- **Schedule** of hand sizes: `1 (×N), 2…7, 8 (×N), 7…2, 1 (×N)`. The 1-card and 8-card phases **both** repeat once per player. Generated at game creation and stored on the game.
- **Scoring**: an exact bid scores `hitBonus + tricks`, plus optional bonuses for hitting a bid of 0 or the maximum bid. A miss scores `−|bid − tricks| × missPenaltyPerTrick`.
- **Dealer constraint**: the sum of bids may not equal the hand size. Can be turned off per game.
- **Premiere**: every `premiereStreakLength` consecutive exact bids earns `premiereBonus`, and it fires again at each further multiple. 1-card rounds are ignored: they neither extend nor break a streak. `computeRoundScores` needs the `priorStreaks(...)` result to award it; leaving that argument out silently drops the bonus.
- Trump is deliberately not recorded.

### Phase 10

- Phases are completed in order. A player advances by completing their phase, whether or not they went out.
- The player who goes out (`wentOutId`) scores 0 and implicitly completes their current phase. Everyone else adds the penalty entered for them.
- Another player having cleared phase 10 does not end the game; the player going out must have cleared it. The winner is the lowest total among **all** who have cleared all 10, so not necessarily whoever went out.
- `currentPhase` returns 1–11, where 11 means all cleared. Use `displayPhase` for display.
- Lowest-wins means the shared `Scoreboard`, which ranks highest first, does not fit; Phase 10 renders its own standings.
- Penalty config values only drive the quick-add buttons; the domain scores whatever total was entered.
- Unlike the other games, per-hand scores are not persisted. They are derived from the stored penalties.

### Remi

- **Melded**: `meldedValue − rackValue`, plus the Joly first-meld bonus, minus the Joly-on-rack penalty, plus the identical-exposed bonus. The winner also gets `winnerBonus`, and `selfWinBonus` for melding all 14 tiles at once.
- **Did not meld**: a flat `−noMeldPenalty`, or `−100 − rackValue` in `rackBased` mode. This **replaces** the formula above, except that the Joly-on-rack penalty still applies.
- `winnerId: null` is valid: the wall ran out and nobody gets the winner bonus.
- House rule, off by default: `doubleScoreOnJolyDiscardWin` doubles the winner's hand score after all bonuses.
- At most one player per hand may have the Joly first-meld flag, and at most one the identical-exposed flag.
- `initialMeldThreshold` is display only.

## Scoring configuration

Defaults are **conventions, not law**: users override them per game in each NewGame screen, and the chosen config is stored on the game. The structure is fixed; the numbers are configuration.

Point values are stored as **non-negative magnitudes** in every game, and the scorer applies the sign. NewGame inputs enforce this with `min="0"` and `Math.abs`. In Rentz the sign comes from `CONTRACT_META[id].sign` in `domain/contracts.ts`, applied through `signed(...)`.

## Persistence and export

**Changing a persisted shape** (game, round/hand, or scoring config) affects existing users' data in two places. Handle both:

1. **IndexedDB**: bump `DB_VERSION` and add a migration step in the game's `storage/db.ts`. `rentz/storage/db.ts` has worked examples.
2. **Import**: give the new field a Zod default or preprocess step in `storage/exportImport.ts`, so old backups still parse. Choose a default that preserves historical scores (an imported Whist game without `premiereBonus` gets 0, not the current default of 10).

**Export formats**: each game's summary screen emits `<gameId>-scoring-app`, and the landing screen's Export all emits a `scoring-pad` envelope covering every game. Every Import button accepts both. Keep old per-game files importable.

## i18n

- English is the fallback language; Romanian is toggled in the header. The choice is stored under `rentz.lang` in `localStorage`; the old name is kept so existing users keep their setting.
- Shared strings live in the `common` namespace (`src/core/i18n/locales/`), game strings in the game's own. Use `useTranslation('<gameId>')` inside a game and `useTranslation()` in core and on the landing screen.
- **Add every UI string to both `en.json` and `ro.json` in the same change.** Missing Romanian keys silently fall back to English.
- Never display raw ids. Rentz contracts are looked up via `contracts.<id>.label` / `.short` / `.kind`.

## Common changes

**Changing a scoring rule**: update `config/scoringDefaults.ts`, `domain/types.ts`, `domain/scoring.ts` and `domain/validation.ts` as needed, then the entry and NewGame screens, both locale files, and the tests in `tests/games/<gameId>/`. If the persisted shape changed, follow "Persistence and export". A new Rentz contract also needs an entry in `ALL_CONTRACTS` and `CONTRACT_META`.

**Adding a game**: mirror an existing module's structure (`whist` is the simplest round-based one, `phase10` the simplest hand-based one), then wire it in at these points:

1. A lazy route in `App.tsx`.
2. A tile in `src/ui/screens/HomeScreen.tsx`, with `landing.<gameId>` strings in both common locale files.
3. Its adapter in `loadAdapters()` in `src/core/storage/unifiedExportImport.ts`. Without this, Export all silently omits the game.
4. Its i18n namespace, registered at module level in the game's `index.tsx`.

## PWA gotchas

- The dev server has no service worker. **Test offline behavior with `npm run build && npm run preview`.**
- `registerType: 'autoUpdate'` makes open pages reload by themselves once a new service worker activates. In this mode the plugin never calls `onNeedRefresh`, so the banner in `UpdateBanner.tsx` does not appear.
- All assets are precached and there is no runtime caching. Vercel Analytics and Speed Insights are the only network calls; nothing may depend on them.
- Icons are SVG only. iOS Safari may ignore them for "Add to Home Screen"; switch to PNG if that matters.

## Verifying a change

1. `npm test`, `npm run lint` and `npm run build` all pass. The build is also the typecheck.
2. For UI or scoring changes, run `npm run preview`, play through each affected game, and check totals against a hand-computed reference. For Rentz, cover every contract.
3. Switch EN ↔ RO mid-game: labels change, totals and state do not.
4. For storage changes, export and re-import on a fresh profile, using both the per-game file and Export all. Totals must match.
5. For PWA or asset changes, go offline in DevTools and reload: the app loads and games persist.

## Commits

Start every commit message with a type prefix: `feat:`, `fix:`, `refactor:` (no behavior change), `chore:` (config, dependencies, CI), `test:`, or `docs:`.
