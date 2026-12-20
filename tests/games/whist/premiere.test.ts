import { describe, expect, it } from 'vitest';
import { hitsToPremiere, premiereEarners } from '../../../src/games/whist/domain/scoring';
import { generateSchedule } from '../../../src/games/whist/domain/schedule';
import { cloneDefaultWhistScoring } from '../../../src/games/whist/config/scoringDefaults';
import type { Player, WhistRound } from '../../../src/games/whist/domain/types';

const PLAYERS: Player[] = [
  { id: 'p1', name: 'Adi' },
  { id: 'p2', name: 'Mihai' },
  { id: 'p3', name: 'Dan' },
];
const schedule = generateSchedule(3);

/** p1's results over the first rounds of a 3-player game; p2 and p3 always miss. */
function game(p1Hits: boolean[], overrides = {}) {
  const rounds: WhistRound[] = p1Hits.map((hit, index) => ({
    index,
    handSize: schedule[index],
    pickerId: 'p1',
    entry: {
      bids: { p1: hit ? 0 : 1, p2: 1, p3: 1 },
      tricks: { p1: 0, p2: 0, p3: 0 },
    },
    scores: {},
    committedAt: '2026-06-02T00:00:00Z',
  }));
  return {
    players: PLAYERS,
    schedule,
    rounds,
    scoring: { ...cloneDefaultWhistScoring(), ...overrides },
  };
}

const ones = [true, true, true]; // opening 1-card rounds, never counted
const hits = (n: number): boolean[] => Array<boolean>(n).fill(true);

describe('hitsToPremiere', () => {
  it('reports only players 2 or 1 hits away', () => {
    expect(hitsToPremiere(game([...ones, ...hits(2)]))).toEqual({});
    expect(hitsToPremiere(game([...ones, ...hits(3)]))).toEqual({ p1: 2 });
    expect(hitsToPremiere(game([...ones, ...hits(4)]))).toEqual({ p1: 1 });
  });

  it('starts over after a premiere and after a miss', () => {
    expect(hitsToPremiere(game([...ones, ...hits(5)]))).toEqual({});
    expect(hitsToPremiere(game([...ones, ...hits(8)]))).toEqual({ p1: 2 });
    expect(hitsToPremiere(game([...ones, ...hits(4), false]))).toEqual({});
  });

  it('is empty when the rule is disabled', () => {
    expect(hitsToPremiere(game([...ones, ...hits(4)], { premiereBonus: 0 }))).toEqual({});
  });

  it('ignores players with no streak underway, even with a short streak length', () => {
    expect(hitsToPremiere(game(ones, { premiereStreakLength: 2 }))).toEqual({});
  });

  it('drops players who can no longer complete the streak', () => {
    // 3 ones + 15 counting rounds + 3 ones; one counting round remains here.
    const before = Array<boolean>(11).fill(false);
    expect(hitsToPremiere(game([...ones, ...before, ...hits(3)]))).toEqual({});
    expect(hitsToPremiere(game([...ones, ...before.slice(1), ...hits(4)]))).toEqual({ p1: 1 });
  });
});

describe('premiereEarners', () => {
  it('names the player in the round that completes the streak, and only there', () => {
    const g = game([...ones, ...hits(6)]);
    expect(g.rounds.map((_, i) => premiereEarners(g, i))).toEqual([
      [], [], [], [], [], [], [], ['p1'], [],
    ]);
  });

  it('is empty for a missing round or a disabled rule', () => {
    expect(premiereEarners(game([]), -1)).toEqual([]);
    expect(premiereEarners(game([...ones, ...hits(5)], { premiereBonus: 0 }), 7)).toEqual([]);
  });
});
