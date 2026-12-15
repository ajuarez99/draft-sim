/** Display titles for each superlative kind. Shared by the Superlatives page, Home and the trophy case. */
import type { SuperlativeKind } from './api'

export const TITLES: Record<SuperlativeKind, { title: string; subtitle?: string; note?: string }> = {
  HIGHEST_WEEK: { title: 'Highest week' },
  LOWEST_WEEK: { title: 'Lowest week' },
  BIGGEST_BLOWOUT: { title: 'Biggest blowout' },
  CLOSEST_GAME: { title: 'Closest game' },
  CLOSE_WINS: { title: 'Closest wins', subtitle: 'Escape artist' },
  CLOSE_LOSSES: { title: 'Closest losses', subtitle: 'Heartbreak kid' },
  LUCKIEST: { title: 'Luckiest' },
  UNLUCKIEST: { title: 'Unluckiest' },
  MOST_BENCH_POINTS: { title: 'Most bench points' },
  // Amended 2026-12-14: the "6" is WaiverPickupAttribution.PICKUP_WINDOW_WEEKS; change both together.
  WAIVER_WIRE_WARRIOR: { title: 'Waiver Wire Warrior', note: "Points a pickup scores in your lineup during his first 6 weeks on your team, counting the week you added him. Adds made before opening day don't count." },
  // US7 (added 2026-09-28): player-headed, not team-headed -- see the
  // isPlayerHeadedKind branch in SuperlativeCard.
  JABARI_SMITH_JR: { title: 'The Jabari Smith Jr. Award' },
  // FR-013: this line is not a caveat that shows up only when relevant -- the
  // award's whole premise is that the source is never the injury tag, so it
  // is printed unconditionally under the title (T049), not folded into a
  // holder line the way other kinds' figures are.
  JOEL_EMBIID: { title: 'The Joel Embiid Award', note: "Weeks missed, cause unknown. An estimate: each week he sat out entirely costs one game's average, and a week he played any game costs nothing." },
  UNETHICAL: { title: 'The Unethical Award' },
  // Spec 051: pickups judged against Sleeper's platform-wide trending list at the time they were made.
  TRENDING_TONY: { title: 'The Trending Tony' },
  // Spec 080. Each note says what counts (FR-011).
  HEATER: { title: 'Heater', note: 'Longest run of consecutive wins. A tie ends a run.' },
  ICE_COLD: { title: 'Ice Cold', note: 'Longest run of consecutive losses. A tie ends a run.' },
  MR_CONSISTENT: { title: 'Mr. Consistent', note: "Steadiest scorer: how much a team's weekly score moves around, measured against the league's average each week. Smaller is steadier. Needs 4 final weeks (hand-set)." },
  BOOM_OR_BUST: { title: 'Boom or Bust', note: "Wildest scorer: how much a team's weekly score moves around, measured against the league's average each week. Bigger is wilder. Needs 4 final weeks (hand-set)." },
  EMPTY_SEAT: { title: 'Empty Seat', note: "Starting slots left empty, or held by a player who didn't play or had no game that week. A starter who played and scored 0 doesn't count. Nobody is named below 2 (hand-set). Finished weeks only." },
  FLEECED: { title: 'Fleeced', note: "Points received minus points given up in trades: what the players you got scored for you, minus what the players you sent away scored for their new team. Most negative wins. FAAB and picks that haven't become a player count as zero. Completed regular-season weeks only. A team needs 2 counted trades to be ranked (hand-set)." },
}
