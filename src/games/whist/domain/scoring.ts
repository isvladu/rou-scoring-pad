import type { Player, PlayerId, WhistGame, WhistRound, WhistRoundEntry } from './types';
import type { WhistScoringConfig } from '../config/scoringDefaults';

/**
 * Per-player streak length going INTO a hypothetical next round, derived
 * from the round history. Hand-size-1 rounds are skipped entirely — they
 * neither grow the streak nor reset it. A non-1 round either bumps the
 * streak by 1 (hit) or zeroes it (miss).
 */
export function priorStreaks(
  players: Player[],
  rounds: readonly WhistRound[],
): Record<PlayerId, number> {
  const out: Record<PlayerId, number> = {};
  for (const p of players) out[p.id] = 0;
  for (const r of rounds) {
    if (r.handSize === 1) continue;
    for (const p of players) {
      const bid = r.entry.bids[p.id] ?? 0;
      const tricks = r.entry.tricks[p.id] ?? 0;
      out[p.id] = bid === tricks ? out[p.id] + 1 : 0;
    }
  }
  return out;
}

/**
 * Whether an exact bid in this round completes a premiere streak, given the
 * player's streak going INTO the round. Single source of truth for the rule:
 * 1-card rounds never count, and a 0 bonus or length disables it.
 */
function hitCompletesPremiere(
  priorStreak: number,
  handSize: number,
  scoring: WhistScoringConfig,
): boolean {
  return (
    handSize > 1 &&
    scoring.premiereBonus > 0 &&
    scoring.premiereStreakLength > 0 &&
    (priorStreak + 1) % scoring.premiereStreakLength === 0
  );
}

/** Players who earned the premiere bonus in the given committed round. */
export function premiereEarners(
  game: Pick<WhistGame, 'players' | 'rounds' | 'scoring'>,
  roundIndex: number,
): PlayerId[] {
  const round = game.rounds[roundIndex];
  if (!round) return [];
  const prior = priorStreaks(game.players, game.rounds.slice(0, roundIndex));
  return game.players
    .filter(
      (p) =>
        (round.entry.bids[p.id] ?? 0) === (round.entry.tricks[p.id] ?? 0) &&
        hitCompletesPremiere(prior[p.id], round.handSize, game.scoring),
    )
    .map((p) => p.id);
}

/** How many hits away from the bonus a player must be to be called "close". */
const PREMIERE_CLOSE_HITS = 2;

/**
 * Exact bids still needed for the next premiere, for players who are close to
 * it. Players are left out when they have no streak underway, or when too few
 * rounds of 2+ cards remain in the schedule to complete it.
 */
export function hitsToPremiere(
  game: Pick<WhistGame, 'players' | 'rounds' | 'scoring' | 'schedule'>,
): Record<PlayerId, number> {
  const { premiereBonus, premiereStreakLength } = game.scoring;
  const out: Record<PlayerId, number> = {};
  if (premiereBonus <= 0 || premiereStreakLength <= 0) return out;

  const countingRoundsLeft = game.schedule
    .slice(game.rounds.length)
    .filter((handSize) => handSize > 1).length;
  const streaks = priorStreaks(game.players, game.rounds);
  for (const p of game.players) {
    const progress = streaks[p.id] % premiereStreakLength;
    const needed = premiereStreakLength - progress;
    if (progress > 0 && needed <= PREMIERE_CLOSE_HITS && needed <= countingRoundsLeft) {
      out[p.id] = needed;
    }
  }
  return out;
}

/**
 * Per-round score for each player given the entry, the round's hand size,
 * and the scoring config. Pure function — no DOM, no storage, no i18n.
 *
 *   Made bid exactly → + hitBonus + tricks
 *     (+ zeroBidHitBonus if bid === 0)
 *     (+ maxBidHitBonus if bid === handSize)
 *     (+ premiereBonus if this hit completes a premiereStreakLength-streak,
 *        hand-size-1 rounds excluded from the streak)
 *   Missed bid       → − abs(bid − tricks) × missPenaltyPerTrick
 *
 * `priorStreak` is the per-player streak going INTO this round. When omitted
 * (e.g. in domain-only unit tests that don't care about streaks), it's
 * treated as all zeros — the premiere bonus only fires on the 5th hit, so
 * standalone single-round tests are unaffected.
 */
export function computeRoundScores(
  entry: WhistRoundEntry,
  handSize: number,
  players: Player[],
  scoring: WhistScoringConfig,
  priorStreak?: Record<PlayerId, number>,
): Record<PlayerId, number> {
  const out: Record<PlayerId, number> = {};
  for (const p of players) {
    const bid = entry.bids[p.id] ?? 0;
    const tricks = entry.tricks[p.id] ?? 0;
    const hit = bid === tricks;

    let score: number;
    if (hit) {
      score = scoring.hitBonus + tricks;
      if (bid === 0) score += scoring.zeroBidHitBonus;
      if (bid === handSize) score += scoring.maxBidHitBonus;
    } else {
      score = -Math.abs(bid - tricks) * scoring.missPenaltyPerTrick;
    }

    if (hit && hitCompletesPremiere(priorStreak?.[p.id] ?? 0, handSize, scoring)) {
      score += scoring.premiereBonus;
    }

    out[p.id] = score;
  }
  return out;
}

export function totalScores(players: Player[], rounds: WhistRound[]): Record<PlayerId, number> {
  const totals: Record<PlayerId, number> = {};
  for (const p of players) totals[p.id] = 0;
  for (const r of rounds) {
    for (const p of players) totals[p.id] += r.scores[p.id] ?? 0;
  }
  return totals;
}
