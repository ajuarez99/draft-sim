package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.engine.WaiverPickupAttribution.CompletedAdd;

import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

/**
 * Trade lab (specs/081-trade-lab): for a hypothetical trade, what each player was credited on the team that
 * held him in every final week, the roster-spot cost of a two-for-one, the net and a running total.
 *
 * <p>Pure and static, like {@link WaiverPickupAttribution} and {@link OwnershipTimeline}: no Spring, no
 * Postgres, so every rule is tested with exact numbers. It reuses, rather than restates, two rules:
 * {@link OwnershipTimeline#holdingOf} (who held a player in a week: the roster that started him, else every
 * roster listing him) and {@link WaiverPickupAttribution#arrivalAsPickup} (what counts as a pickup).
 *
 * <p>Realized, stored credits only. No projection, and no re-picking of anyone's lineup.
 */
public final class TradeLab {

    private TradeLab() {}

    public enum Flag { BENCHED, OTHER_TEAM, FREE_AGENT, ALREADY_YOURS, ALREADY_THEIRS, DIDNT_PLAY, SAT_CREDITED_GAME, BYE }

    public enum Direction { GAINED, TO_MAKE_UP, EVEN }

    public enum Status { COUNTED, MISSING }

    public enum LockData { AVAILABLE, NONE }

    public enum ScoreSource { FEED, OFFICIAL, COMMISSIONER }

    /**
     * One roster's stored week. {@code points} empty means the stored {@code {}} (no answer for the week) and
     * {@code starters} null means the starters list was never stored; either makes the week MISSING.
     */
    public record Breakdown(int week, int rosterId, double startersPoints, Map<String, Double> points,
                            Set<String> starters) {
        boolean usable() {
            // An empty starters set is as unusable as an unstored one: every player would read BENCHED and
            // no pickup would show, a quiet wrong answer rather than a missing week.
            return points != null && !points.isEmpty() && starters != null && !starters.isEmpty();
        }
    }

    /** A resolved non-feed team-week score (official or commissioner), for the mismatch note. */
    public record OfficialScore(double points, ScoreSource source) {}

    /** One played game of one player, scored under the league's scoring. */
    public record GameScore(LocalDate date, double points) {}

    /** A provable lock on one holder's player in one week. */
    public record LockInfo(LocalDate gameDate, double lastGamePoints) {}

    public record LockKey(int week, int rosterId, String playerId) {}

    /**
     * @param weeks            the final regular-season weeks to consider, ascending
     * @param allRosterIds     every roster in the league; a week is COUNTED only if all have a usable breakdown
     * @param teamNames        roster id to team name
     * @param adds             completed adds ({@link WaiverPickupAttribution#completedAdds})
     * @param seasonOpensAt    null when no schedule is stored
     * @param lockInLeague     whether lock markers apply at all
     * @param lockWeeks        weeks the lock computation covers (empty unless it was MEASURED)
     * @param lockReason       why lock data is absent when {@code lockInLeague} but a week is not covered
     * @param locks            provable locks by (week, holder roster, player)
     * @param gameFlags        basketball: DIDNT_PLAY / SAT_CREDITED_GAME apply
     * @param gamesPlayed      player id to week to games played (basketball)
     * @param weeksWithGames   weeks whose games are ingested (basketball); no DIDNT_PLAY outside them
     * @param byeWeeks         player id to the weeks his team had no game (football)
     * @param officialScores   week to roster to a non-feed score; absent means the feed is the answer
     * @param enteredLocks     MY roster's hand-entered locks: (week, my roster, player) to the game date entered
     * @param weekGames        basketball lock-in leagues: player to week to his played games, scored under the
     *                         league's scoring, date order, NOT yet cut at his arrival on my roster
     */
    public record Inputs(List<Integer> weeks, List<Breakdown> breakdowns, Set<Integer> allRosterIds,
                         Map<Integer, String> teamNames, int myRosterId, int partnerRosterId,
                         List<String> give, List<String> get,
                         List<CompletedAdd> adds, Instant seasonOpensAt,
                         boolean lockInLeague, Set<Integer> lockWeeks, String lockReason,
                         Map<LockKey, LockInfo> locks,
                         boolean gameFlags, Map<String, Map<Integer, Integer>> gamesPlayed, Set<Integer> weeksWithGames,
                         Map<String, Set<Integer>> byeWeeks,
                         Map<Integer, Map<Integer, OfficialScore>> officialScores,
                         Map<LockKey, LocalDate> enteredLocks, Map<String, Map<Integer, List<GameScore>>> weekGames) {}

    /**
     * @param entered    true when {@code points} and {@code lock} come from a lock the owner entered
     * @param feedPoints the feed credit an entered lock replaced; null when nothing was entered
     * @param games      my give cells only: his games that week from his arrival on my roster, to choose from;
     *                   null on a partner cell and wherever the league has no lock-ins
     */
    public record Cell(String playerId, double points, Double heldPoints, List<Flag> flags,
                       Integer heldByRosterId, Integer gamesPlayed, LockInfo lock,
                       boolean entered, Double feedPoints, List<GameScore> games) {}

    public record Pickup(String playerId, double points, LockInfo lock,
                         boolean entered, Double feedPoints, List<GameScore> games) {}

    /**
     * One team's feed and official total for a week, for the mismatch note. {@code officialTotal} null when the
     * feed is the answer. {@code correctedTotal} (my team only) is the feed total with each entered lock's
     * credit in place of the feed's; null when nothing is entered that week.
     */
    public record TeamScore(int rosterId, double feedTotal, Double officialTotal, ScoreSource scoreSource,
                            Double correctedTotal) {}

    /** An entered lock of mine that counts in {@code correctedTotal} but sits on no row of this trade's week. */
    public record EnteredNote(String playerId, double points, double feedPoints) {}

    /** An entered lock whose game is no longer one of the player's games, so the feed's credit is used instead. */
    public record IgnoredEntry(String playerId, LocalDate gameDate) {}

    /**
     * Totals and running are null on a MISSING week. {@code enteredElsewhere} and {@code enteredIgnored} (my
     * entries only, both empty on a MISSING week) name what the rows cannot: entries that move
     * {@code mine.correctedTotal} without being a give or pickup row here, and entries that were dropped.
     */
    public record WeekRow(int week, Status status, String missingReason,
                          List<Cell> give, List<Cell> get, List<Pickup> pickups, int missingPickups,
                          int pickupsMade, int pickupsVisible,
                          Double giveTotal, Double getTotal, Double net, Double running,
                          LockData lockData, String lockDataReason,
                          TeamScore mine, TeamScore partner, boolean scoreMismatch,
                          List<EnteredNote> enteredElsewhere, List<IgnoredEntry> enteredIgnored) {}

    /**
     * {@code throughWeek} is the last COUNTED week (0 when none). {@code total} and {@code direction} are null
     * when no week was counted: there is nothing to compare, which is not the same as an even trade (CR-04).
     * {@code getTotalCounted} is the get side's credited points over the counted weeks, the number
     * {@code getPointsWhileNotStarted} is a part of (CR-02).
     */
    public record Result(int throughWeek, int weeksCounted, List<Integer> weeksSkipped, int spotsLost,
                         List<WeekRow> weeks, Double total, Direction direction,
                         double getTotalCounted, double getPointsWhileNotStarted, List<String> caveats) {}

    public static final String CAVEAT_NO_RELINEUP = "Adds up credited points; does not re-pick your lineup.";
    public static final String CAVEAT_SPOT_FREED = "The roster spot you'd free up is not valued.";
    public static final String CAVEAT_PICKUPS_UNDERSTATE =
            "Streamers you dropped before the week closed aren't in Sleeper's weekly breakdown, so the roster-spot cost usually understates the spot.";
    public static final String CAVEAT_LOCKS =
            "Only provable locks are marked; a lock on the week's last game looks the same as riding it out.";

    public static Result evaluate(Inputs in) {
        int spotsLost = Math.max(0, in.get().size() - in.give().size());
        Map<Integer, Map<Integer, Breakdown>> byWeek = new HashMap<>();
        for (Breakdown b : in.breakdowns()) byWeek.computeIfAbsent(b.week(), k -> new HashMap<>()).put(b.rosterId(), b);
        Set<String> proposal = new HashSet<>(in.give());
        proposal.addAll(in.get());

        List<WeekRow> rows = new ArrayList<>();
        List<Integer> skipped = new ArrayList<>();
        double running = 0.0;
        double notStarted = 0.0;
        double getCounted = 0.0;
        int counted = 0;
        int through = 0;

        for (int week : in.weeks()) {
            Map<Integer, Breakdown> rosters = byWeek.getOrDefault(week, Map.of());
            List<String> unusable = new ArrayList<>();
            for (int rid : new TreeSet<>(in.allRosterIds())) {
                Breakdown b = rosters.get(rid);
                if (b == null || !b.usable()) unusable.add(in.teamNames().getOrDefault(rid, "Roster " + rid));
            }
            if (!unusable.isEmpty() || !rosters.containsKey(in.myRosterId()) || !rosters.containsKey(in.partnerRosterId())) {
                skipped.add(week);
                String reason = unusable.isEmpty() ? "No stored scores for this week."
                        : "No stored scores for " + String.join(", ", unusable) + ".";
                rows.add(missing(week, reason));
                continue;
            }

            List<OwnershipTimeline.WeekRow> holdRows = new ArrayList<>();
            for (Breakdown b : rosters.values()) {
                holdRows.add(new OwnershipTimeline.WeekRow(week, b.rosterId(), b.points(), b.starters()));
            }
            holdRows.sort(Comparator.comparingInt(OwnershipTimeline.WeekRow::rosterId));

            List<Cell> giveCells = new ArrayList<>();
            double giveTotal = 0.0;
            for (String p : in.give()) {
                Cell c = cell(in, week, p, in.myRosterId(), holdRows, rosters);
                giveCells.add(c);
                giveTotal = round2(giveTotal + c.points());
            }
            List<Cell> getCells = new ArrayList<>();
            double getTotal = 0.0;
            for (String p : in.get()) {
                Cell c = cell(in, week, p, in.partnerRosterId(), holdRows, rosters);
                getCells.add(c);
                getTotal = round2(getTotal + c.points());
                if (c.flags().contains(Flag.BENCHED)) notStarted = round2(notStarted + c.points());
            }

            Breakdown mine = rosters.get(in.myRosterId());
            List<Pickup> pickups = new ArrayList<>();
            int missingPickups = 0;
            // A get player already on my roster does not take a new spot that week, so that week's spot cost is
            // the trade's minus those players (CR-09).
            int weekSpots = Math.max(0, spotsLost - countFlagged(getCells, Flag.ALREADY_YOURS));
            if (weekSpots > 0) {
                List<Pickup> candidates = new ArrayList<>();
                for (String s : mine.starters()) {
                    if (proposal.contains(s)) continue;
                    if (WaiverPickupAttribution.arrivalAsPickup(in.adds(), week, in.myRosterId(), s, in.seasonOpensAt()).isEmpty()) continue;
                    double feed = round2(mine.points().getOrDefault(s, 0.0));
                    Effective e = effective(in, week, s, feed, lockFor(in, week, in.myRosterId(), s), true);
                    candidates.add(new Pickup(s, e.points(), e.lock(), e.entered(), e.feedPoints(), e.games()));
                }
                candidates.sort(Comparator.comparingDouble(Pickup::points).thenComparing(Pickup::playerId));
                for (int i = 0; i < Math.min(weekSpots, candidates.size()); i++) {
                    pickups.add(candidates.get(i));
                    giveTotal = round2(giveTotal + candidates.get(i).points());
                }
                missingPickups = weekSpots - pickups.size();
            }

            int made = 0;
            int visible = 0;
            for (CompletedAdd a : in.adds()) {
                if (a.week() != week || a.rosterId() != in.myRosterId()) continue;
                if (!"WAIVER".equals(a.type()) && !"FREE_AGENT".equals(a.type())) continue;
                if (in.seasonOpensAt() != null && a.createdAt() != null && a.createdAt().isBefore(in.seasonOpensAt())) continue;
                made++;
                if (mine.points().containsKey(a.playerId())) visible++;
            }

            double net = round2(getTotal - giveTotal);
            running = round2(running + net);
            counted++;
            through = Math.max(through, week);
            getCounted = round2(getCounted + getTotal);

            LockData lockData = in.lockInLeague() && in.lockWeeks().contains(week) ? LockData.AVAILABLE : LockData.NONE;
            String lockReason = lockData == LockData.NONE && in.lockInLeague() ? in.lockReason() : null;

            Set<String> shown = new HashSet<>(in.give());
            for (Pickup p : pickups) shown.add(p.playerId());
            EnteredView entries = enteredView(in, week, mine, shown);
            TeamScore mineScore = score(in, week, mine, entries.corrected());
            TeamScore partnerScore = score(in, week, rosters.get(in.partnerRosterId()), null);
            boolean mismatch = mismatch(mineScore) || mismatch(partnerScore);

            rows.add(new WeekRow(week, Status.COUNTED, null, giveCells, getCells, pickups, missingPickups,
                    made, visible, giveTotal, getTotal, net, running, lockData, lockReason,
                    mineScore, partnerScore, mismatch, entries.elsewhere(), entries.ignored()));
        }

        Double total = null;
        Direction direction = null;
        if (counted > 0) {
            total = round2(running) + 0.0; // + 0.0 turns -0.0 into 0.0
            direction = total > 0 ? Direction.GAINED : total < 0 ? Direction.TO_MAKE_UP : Direction.EVEN;
        }

        List<String> caveats = new ArrayList<>();
        caveats.add(CAVEAT_NO_RELINEUP);
        if (in.get().size() < in.give().size()) caveats.add(CAVEAT_SPOT_FREED);
        if (spotsLost > 0) caveats.add(CAVEAT_PICKUPS_UNDERSTATE);
        if (in.lockInLeague()) caveats.add(CAVEAT_LOCKS);

        return new Result(through, counted, skipped, spotsLost, rows, total, direction, getCounted, notStarted, caveats);
    }

    private static int countFlagged(List<Cell> cells, Flag flag) {
        int n = 0;
        for (Cell c : cells) if (c.flags().contains(flag)) n++;
        return n;
    }

    /**
     * Weeks a player's team had no game, judged by the team he was on THAT week (CR-06).
     *
     * @param teamWhenPlayed week to the team he played for, from his own game rows (a week he played is never a bye)
     * @param fixedTeam      a team code that is the player's team in every week (a D/ST id), else null
     * @param playingWeeks   team to the weeks it has a game
     * @param scheduleWeeks  weeks that exist in the stored schedule
     * @param weeks          the weeks to judge
     *
     * <p>A week with no row takes the team of his nearest earlier and nearest later game; when those differ
     * (he moved in between), or he has no rows at all, his team that week cannot be established and the week
     * is not flagged, rather than guessed from where he is now.
     */
    public static Set<Integer> byeWeeksOf(NavigableMap<Integer, String> teamWhenPlayed, String fixedTeam,
                                          Map<String, Set<Integer>> playingWeeks, Set<Integer> scheduleWeeks,
                                          Collection<Integer> weeks) {
        Set<Integer> byes = new TreeSet<>();
        for (int w : weeks) {
            if (!scheduleWeeks.contains(w) || teamWhenPlayed.containsKey(w)) continue;
            String team = fixedTeam;
            if (team == null) {
                Map.Entry<Integer, String> before = teamWhenPlayed.lowerEntry(w);
                Map.Entry<Integer, String> after = teamWhenPlayed.higherEntry(w);
                if (before != null && after != null && !before.getValue().equals(after.getValue())) continue;
                if (before != null) team = before.getValue();
                else if (after != null) team = after.getValue();
            }
            if (team == null) continue;
            Set<Integer> playing = playingWeeks.get(team);
            if (playing != null && !playing.contains(w)) byes.add(w);
        }
        return byes;
    }

    /** The team a player was on when he faced {@code opponent} in one week's games, or null if none matches. */
    public static String teamFacing(Collection<com.ballknowers.draftsim.ingest.SportSchedule.Game> gamesInWeek, String opponent) {
        if (opponent == null) return null;
        for (var g : gamesInWeek) {
            if (opponent.equals(g.home()) && g.away() != null) return g.away();
            if (opponent.equals(g.away()) && g.home() != null) return g.home();
        }
        return null;
    }

    private static WeekRow missing(int week, String reason) {
        return new WeekRow(week, Status.MISSING, reason, List.of(), List.of(), List.of(), 0, 0, 0,
                null, null, null, null, LockData.NONE, null, null, null, false, List.of(), List.of());
    }

    private static boolean mismatch(TeamScore s) {
        return s.officialTotal() != null && Math.abs(s.officialTotal() - s.feedTotal()) >= 0.01;
    }

    private static TeamScore score(Inputs in, int week, Breakdown b, Double corrected) {
        OfficialScore o = in.officialScores().getOrDefault(week, Map.of()).get(b.rosterId());
        if (o == null) return new TeamScore(b.rosterId(), round2(b.startersPoints()), null, ScoreSource.FEED, corrected);
        return new TeamScore(b.rosterId(), round2(b.startersPoints()), round2(o.points()), o.source(), corrected);
    }

    /**
     * What my entered locks do to one week. {@code corrected} is the feed total with each of my starters'
     * entered credit in place of the feed's: {@code feedTotal - sum(feed credit) + sum(entered credit)}, round2
     * after each step; null when no starter has an applied entry. {@code elsewhere} lists applied entries whose
     * player is on no row shown for this trade ({@code shown}: the give players and the charged pickups), so the
     * note can name what the rows cannot (CR-04a). {@code ignored} lists entries on my starters whose game is no
     * longer one of his games (CR-04b). Only starters are walked: a bench player has no lock (CR-03).
     */
    private record EnteredView(Double corrected, List<EnteredNote> elsewhere, List<IgnoredEntry> ignored) {}

    private static EnteredView enteredView(Inputs in, int week, Breakdown mine, Set<String> shown) {
        List<EnteredNote> elsewhere = new ArrayList<>();
        List<IgnoredEntry> ignored = new ArrayList<>();
        if (!in.lockInLeague()) return new EnteredView(null, elsewhere, ignored);
        double total = round2(mine.startersPoints());
        boolean any = false;
        for (String s : new TreeSet<>(mine.starters())) {
            double feed = round2(mine.points().getOrDefault(s, 0.0));
            Effective e = effective(in, week, s, feed, null, true);
            if (e.entered()) {
                any = true;
                total = round2(total - feed);
                total = round2(total + e.points());
                if (!shown.contains(s)) elsewhere.add(new EnteredNote(s, e.points(), feed));
            } else {
                LocalDate chosen = in.enteredLocks().get(new LockKey(week, in.myRosterId(), s));
                if (chosen != null) ignored.add(new IgnoredEntry(s, chosen));
            }
        }
        return new EnteredView(any ? total : null, elsewhere, ignored);
    }

    /** What a player on MY roster counts for in one week, with his lock entered or not. */
    private record Effective(double points, LockInfo lock, boolean entered, Double feedPoints, List<GameScore> games) {}

    /**
     * My player's week: the feed credit unless the owner entered a lock for him and the game they named is one
     * of his games from his arrival here. An entered lock whose game is no longer there (a stat feed that moved)
     * is ignored rather than guessed at. The entered game being his last game means "not locked": {@code lock}
     * is null but {@code entered} is true.
     */
    private static Effective effective(Inputs in, int week, String player, double feed, LockInfo feedLock,
                                       boolean started) {
        // A bench player has no lock to enter (CR-03): no choices, no correction.
        if (!started) return new Effective(feed, feedLock, false, null, null);
        List<GameScore> games = gamesOnMyRoster(in, week, player);
        LocalDate chosen = in.enteredLocks().get(new LockKey(week, in.myRosterId(), player));
        if (chosen != null && games != null) {
            for (GameScore g : games) {
                if (!g.date().equals(chosen)) continue;
                double last = games.get(games.size() - 1).points();
                boolean isLast = g.date().equals(games.get(games.size() - 1).date());
                return new Effective(g.points(), isLast ? null : new LockInfo(g.date(), last), true, feed, games);
            }
        }
        return new Effective(feed, feedLock, false, null, games);
    }

    private static List<GameScore> gamesOnMyRoster(Inputs in, int week, String player) {
        if (!in.lockInLeague()) return null;
        List<GameScore> raw = in.weekGames().getOrDefault(player, Map.of()).get(week);
        if (raw == null) return List.of();
        return gamesAfterArrival(in.adds(), week, in.myRosterId(), player, raw);
    }

    private static final java.time.ZoneId ET = java.time.ZoneId.of("America/New_York");

    /**
     * His games from the day he joined {@code rosterId}: those dated before his most recent add's date (in
     * Eastern time, the way game dates are stored) are cut. A game on the add's own date stays: the add's
     * timestamp cannot say whether that game had started, and dropping a credited game would make it
     * impossible to enter. No add, or an add with no stored time, cuts nothing.
     */
    public static List<GameScore> gamesAfterArrival(List<CompletedAdd> adds, int week, int rosterId, String player,
                                                    List<GameScore> games) {
        Optional<CompletedAdd> arrival = WaiverPickupAttribution.latestArrival(adds, week, rosterId, player);
        if (arrival.isEmpty() || arrival.get().createdAt() == null) return List.copyOf(games);
        LocalDate from = arrival.get().createdAt().atZone(ET).toLocalDate();
        List<GameScore> out = new ArrayList<>();
        for (GameScore g : games) if (!g.date().isBefore(from)) out.add(g);
        return out;
    }

    /** One proposal player in one week, against the roster that side of the trade belongs to. */
    private static Cell cell(Inputs in, int week, String player, int sideRoster, List<OwnershipTimeline.WeekRow> holdRows,
                             Map<Integer, Breakdown> rosters) {
        OwnershipTimeline.Holding h = OwnershipTimeline.holdingOf(holdRows, player);
        Integer holder = holderOf(h, in);
        EnumSet<Flag> flags = EnumSet.noneOf(Flag.class);
        if (holder == null) {
            flags.add(Flag.FREE_AGENT);
            return new Cell(player, 0.0, null, sorted(flags), null, null, null, false, null, null);
        }
        Breakdown hb = rosters.get(holder);
        double credit = round2(hb.points().getOrDefault(player, 0.0));
        double points = credit;
        Double heldPoints = null;
        Integer heldBy = null;
        boolean isGive = sideRoster == in.myRosterId();
        if (holder != sideRoster) {
            heldBy = holder;
            if (!isGive && holder == in.myRosterId()) {
                flags.add(Flag.ALREADY_YOURS);
                points = 0.0;
                heldPoints = credit;
            } else if (isGive && holder == in.partnerRosterId()) {
                flags.add(Flag.ALREADY_THEIRS);
                points = 0.0;
                heldPoints = credit;
            } else {
                flags.add(Flag.OTHER_TEAM);
            }
        }
        if (!hb.starters().contains(player)) flags.add(Flag.BENCHED);

        LockInfo lock = lockFor(in, week, holder, player);
        boolean entered = false;
        Double feedPoints = null;
        List<GameScore> choices = null;
        // Only my own give players, held by my roster, can be corrected; the partner's side stays on the feed.
        if (isGive && holder == in.myRosterId()) {
            Effective e = effective(in, week, player, credit, lock, hb.starters().contains(player));
            points = e.points();
            lock = e.lock();
            entered = e.entered();
            feedPoints = e.feedPoints();
            choices = e.games();
        }

        // The zero-credit flags explain a 0.0 in the cell, so they are judged on what the cell now shows.
        Integer games = null;
        if (credit == 0.0 && points == 0.0) {
            if (in.gameFlags() && in.weeksWithGames().contains(week)) {
                int g = in.gamesPlayed().getOrDefault(player, Map.of()).getOrDefault(week, 0);
                if (g == 0) flags.add(Flag.DIDNT_PLAY);
                else {
                    flags.add(Flag.SAT_CREDITED_GAME);
                    games = g;
                }
            }
            if (in.byeWeeks().getOrDefault(player, Set.of()).contains(week)) flags.add(Flag.BYE);
        }
        return new Cell(player, points, heldPoints, sorted(flags), heldBy, games, lock, entered, feedPoints, choices);
    }

    /** The provable lock for this player on this roster that week, else null (also null when the league has no lock-ins). */
    private static LockInfo lockFor(Inputs in, int week, Integer rosterId, String player) {
        return in.lockInLeague() && in.lockWeeks().contains(week)
                ? in.locks().get(new LockKey(week, rosterId, player)) : null;
    }

    /** The starter, else the only lister; with several listers and no starter: mine, then the partner, then the lowest id. */
    private static Integer holderOf(OwnershipTimeline.Holding h, Inputs in) {
        if (h.startedBy() != null) return h.startedBy();
        if (h.rosters().isEmpty()) return null;
        if (h.rosters().size() == 1) return h.rosters().iterator().next();
        if (h.rosters().contains(in.myRosterId())) return in.myRosterId();
        if (h.rosters().contains(in.partnerRosterId())) return in.partnerRosterId();
        return Collections.min(h.rosters());
    }

    private static List<Flag> sorted(EnumSet<Flag> flags) {
        return List.copyOf(flags);
    }

    static double round2(double d) {
        return Math.round(d * 100.0) / 100.0;
    }
}
