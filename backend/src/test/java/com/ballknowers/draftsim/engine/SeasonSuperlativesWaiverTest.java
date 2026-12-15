package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.engine.SeasonSuperlativesService.DetailRow;
import com.ballknowers.draftsim.engine.SeasonSuperlativesService.PickupDetail;
import com.ballknowers.draftsim.engine.WaiverPickupAttribution.PlayerContribution;
import com.ballknowers.draftsim.engine.WaiverPickupAttribution.RosterTotal;
import com.ballknowers.draftsim.ingest.SportSchedule;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * WAIVER_WIRE_WARRIOR's PICKUP detail rows (specs/008-season-superlatives
 * US3, coordinator follow-up after the live check), run against in-memory
 * fixtures -- no Postgres. PICKUP is the one detail type that didn't carry
 * {@code rosterId} at first; every other type already does, and a tie
 * between two holders needs each row tagged with its OWN holder's roster,
 * not just whichever roster's map entry happened to be read.
 */
class SeasonSuperlativesWaiverTest {

    private static PlayerContribution contribution(String playerId, double points) {
        return new PlayerContribution(playerId, 1, "WAIVER", List.of(2), points);
    }

    @Test
    void tiedHoldersEachGetTheirOwnRosterIdOnTheirPickupRows() {
        RosterTotal rosterA = new RosterTotal(4, 20.0, List.of(contribution("100", 20.0)));
        RosterTotal rosterB = new RosterTotal(7, 20.0, List.of(contribution("200", 20.0)));
        Map<Integer, RosterTotal> byRoster = Map.of(4, rosterA, 7, rosterB);

        List<DetailRow> detail = SeasonSuperlativesService.pickupDetail(
                List.of(4, 7), byRoster, Map.of());

        assertEquals(2, detail.size(), "one PICKUP row per tied holder");
        PickupDetail rowForA = (PickupDetail) detail.stream()
                .filter(d -> ((PickupDetail) d).playerId().equals("100")).findFirst().orElseThrow();
        PickupDetail rowForB = (PickupDetail) detail.stream()
                .filter(d -> ((PickupDetail) d).playerId().equals("200")).findFirst().orElseThrow();

        assertEquals(4, rowForA.rosterId(), "player 100's row belongs to roster 4, its own holder");
        assertEquals(7, rowForB.rosterId(), "player 200's row belongs to roster 7, its own holder");
    }

    @Test
    void topThreePerHolderKeepsThatHolderOwnRosterIdOnEveryRow() {
        RosterTotal roster = new RosterTotal(9, 60.0, List.of(
                contribution("100", 30.0), contribution("200", 20.0),
                contribution("300", 10.0), contribution("400", 0.0)));
        Map<Integer, RosterTotal> byRoster = Map.of(9, roster);

        List<DetailRow> detail = SeasonSuperlativesService.pickupDetail(List.of(9), byRoster, Map.of());

        assertEquals(3, detail.size(), "top 3 only");
        for (DetailRow d : detail) {
            assertEquals(9, ((PickupDetail) d).rosterId());
        }
    }

    // amended 2026-12-14: opening day for the preseason-add cutoff

    @Test
    void seasonOpensAt_isMidnightEasternOfTheEarliestDatedGame() {
        List<SportSchedule.Game> games = List.of(
                new SportSchedule.Game("g2", 1, LocalDate.of(2026, 10, 21), "complete", "BOS", "NYK"),
                new SportSchedule.Game("g0", 1, null, null, null, null),
                new SportSchedule.Game("g1", 1, LocalDate.of(2026, 10, 20), "complete", "OKC", "HOU"));

        // 2026-10-20 is still daylight time in New York (UTC-4).
        assertEquals(Instant.parse("2026-10-20T04:00:00Z"), SeasonSuperlativesService.seasonOpensAt(games));
    }

    @Test
    void seasonOpensAt_isNullWhenNoGameHasADate() {
        assertNull(SeasonSuperlativesService.seasonOpensAt(List.of()));
        assertNull(SeasonSuperlativesService.seasonOpensAt(
                List.of(new SportSchedule.Game("g0", 1, null, null, null, null))));
    }
}

