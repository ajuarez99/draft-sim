package com.ballknowers.draftsim.kalshi;

import org.springframework.stereotype.Service;

import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * What ESPN says about one night, for the page's timeline: the games (tip-off times), the CURRENT injury list, and the
 * NBA news headlines. ESPN is a different host from Kalshi, so none of this goes through the Kalshi rate limiter. Each
 * source fails alone: its list is null and its error string says why. Nothing here is invented.
 */
@Service
public class KalshiContext {

    private static final ZoneId ET = ZoneId.of("America/New_York");
    /** A night runs until 6 AM Eastern, so a 1 AM game still belongs to the evening before. Matches the page's picker. */
    static final long NIGHT_BOUNDARY_HOURS = 6;

    private final EspnNbaClient espn;
    private final KalshiClient kalshi;

    public KalshiContext(EspnNbaClient espn, KalshiClient kalshi) {
        this.espn = espn;
        this.kalshi = kalshi;
    }

    public record Injury(String player, String team, String status, String comment, Instant date) {}

    public record Errors(String games, String injuries, String headlines) {}

    public record Context(LocalDate date, List<EspnNbaClient.Game> games, List<Injury> injuries,
                          List<EspnNbaClient.Headline> headlines, Errors errors) {}

    /** The Eastern night the Kalshi clock is in now. */
    public LocalDate tonight() {
        return kalshi.now().minusSeconds(NIGHT_BOUNDARY_HOURS * 3600).atZone(ET).toLocalDate();
    }

    public Context context(LocalDate date) {
        Instant now = kalshi.now();
        List<EspnNbaClient.Game> games = null;
        List<Injury> injuries = null;
        List<EspnNbaClient.Headline> headlines = null;
        String gamesErr = null, injuriesErr = null, headlinesErr = null;
        try {
            games = new ArrayList<>(espn.scoreboard(date, now).values());
            games.sort(Comparator.comparing(EspnNbaClient.Game::tip).thenComparing(EspnNbaClient.Game::eventSuffix));
        } catch (IOException | RuntimeException e) {
            gamesErr = message(e);
        }
        try {
            injuries = espn.injuries(now).values().stream()
                    .map(i -> new Injury(i.player(), i.team(), i.status(), i.comment(), i.date()))
                    .sorted(Comparator.comparing(Injury::player)).toList();
        } catch (IOException | RuntimeException e) {
            injuriesErr = message(e);
        }
        try {
            headlines = espn.headlines(now);
            if (headlines.isEmpty()) {
                headlines = null;
                headlinesErr = "ESPN's news feed had no articles";
            }
        } catch (IOException | RuntimeException e) {
            headlinesErr = message(e);
        }
        return new Context(date, games, injuries, headlines, new Errors(gamesErr, injuriesErr, headlinesErr));
    }

    private static String message(Exception e) {
        return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
    }
}
