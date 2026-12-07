package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.text.Normalizer;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.ArrayList;

/**
 * ESPN's public (unofficial, unauthenticated) NBA JSON: the scoreboard for tip-off state, so the news detector only
 * watches games that haven't started, and the injury list, to label what a detected repricing was about. Both
 * endpoints were checked live on 2026-11-30. Neither is a documented API; a shape change reads as "no games" /
 * "no label", which makes the detector watch nothing rather than watch live games.
 */
@Component
public class EspnNbaClient {

    private static final ZoneId ET = ZoneId.of("America/New_York");
    private static final DateTimeFormatter KALSHI_DATE = DateTimeFormatter.ofPattern("yyMMMdd", Locale.ENGLISH);
    private static final DateTimeFormatter ESPN_DATE = DateTimeFormatter.ofPattern("yyyyMMdd");
    private static final Duration CACHE = Duration.ofSeconds(60);
    private static final Duration HEADLINES_CACHE = Duration.ofSeconds(120);
    /** A past night's scoreboard no longer changes, so it is kept long. ARBITRARY: hand-set. */
    private static final Duration PAST_SCOREBOARD_CACHE = Duration.ofHours(6);
    /**
     * How long {@link #games} may serve its last good read when the scoreboard is blocked or fails. ARBITRARY: hand-set.
     * Tip times do not move and a game goes pre -> in at most once, so a short-stale map is nearly right; a long-stale
     * one is not.
     */
    static final Duration GAMES_FALLBACK = Duration.ofMinutes(10);

    /**
     * ESPN abbreviation -> Kalshi code, only where they differ. NO/SA/WSH were confirmed against both feeds on
     * 2026-11-30. GS/NY/UTAH are GUESSES (none of those teams had props that night): a wrong guess shows up on the page
     * as an unmatched Kalshi team, and that team is simply not watched.
     */
    static final Map<String, String> ESPN_TO_KALSHI = Map.of(
            "NO", "NOP", "SA", "SAS", "WSH", "WAS", "GS", "GSW", "NY", "NYK", "UTAH", "UTA");

    /*
     * No custom User-Agent, on purpose. Measured 2026-12-07 against /scoreboard: Java's default and a browser string get
     * 200; any agent carrying a crawler-style "+https://…" URL (or "bot") gets 403. A first fix added exactly such an
     * agent and broke the detector locally. Prod's 403s (Dec 3-7) came with Java's default agent, so they were not about
     * the agent: most likely the Railway address. RefusalBackoff is what stops the hammering.
     */

    /** Shared by every ESPN call: one refused endpoint means the host is refusing us. */
    private final RefusalBackoff backoff = new RefusalBackoff();
    /** The wall clock for the backoff; a test passes its own. */
    private final Supplier<Instant> clock;
    private final String base;
    private final HttpClient http;
    private final ObjectMapper mapper;

    private volatile Cached<Map<String, Game>> games;
    private volatile Cached<Map<String, Injury>> injuries;
    private volatile Cached<List<Headline>> headlines;
    private final Map<LocalDate, Cached<Map<String, Game>>> scoreboards = new ConcurrentHashMap<>();

    private record Cached<T>(Instant at, T value) {}

    /** {@code state}: ESPN's pre / in / post. */
    public record Game(String eventSuffix, String away, String home, Instant tip, String state) {
        public boolean preGame() {
            return "pre".equals(state);
        }
    }

    /** {@code team}: Kalshi's code for the player's team, or null when ESPN's record has no team. */
    public record Injury(String player, String team, String status, String comment, Instant date) {}

    /** One ESPN NBA news item. {@code description}, {@code published} and {@code link} can be null. */
    public record Headline(String headline, String description, Instant published, String link) {}

    /** The test constructor below takes a clock; with two constructors Spring must be told which one, or the app won't start. */
    @Autowired
    public EspnNbaClient(@Value("${draftsim.kalshi.espn-base-url:https://site.api.espn.com/apis/site/v2/sports/basketball/nba}") String base,
                         ObjectMapper mapper) {
        this(base, mapper, Instant::now);
    }

    EspnNbaClient(String base, ObjectMapper mapper, Supplier<Instant> clock) {
        this.base = base;
        this.mapper = mapper;
        this.clock = clock;
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    }

    /**
     * Today's and tomorrow's games (US Eastern dates, by {@code now}), keyed by the Kalshi event suffix they would have:
     * {@code 26NOV30DENDET} = date + away + home.
     */
    public Map<String, Game> games(Instant now) throws IOException {
        Cached<Map<String, Game>> c = games;
        if (c != null && c.at().plus(CACHE).isAfter(now)) return c.value();
        Map<String, Game> out = new HashMap<>();
        LocalDate today = now.atZone(ET).toLocalDate();
        try {
            for (LocalDate d : List.of(today, today.plusDays(1))) {
                out.putAll(parseScoreboard(get("/scoreboard?dates=" + d.format(ESPN_DATE))));
            }
        } catch (IOException | RuntimeException e) {
            // Blocked or failing: run on the last good read for a while rather than watch nothing.
            if (c != null && c.at().plus(GAMES_FALLBACK).isAfter(now)) return startedByNow(c.value(), now);
            throw e;
        }
        games = new Cached<>(now, Map.copyOf(out));
        return games.value();
    }

    /**
     * A stale map with every game whose tip has passed marked as started, so the detector still fails closed: it never
     * watches a game that has tipped off because the read that said "pre" is a few minutes old.
     */
    private static Map<String, Game> startedByNow(Map<String, Game> stale, Instant now) {
        Map<String, Game> out = new HashMap<>();
        stale.forEach((k, g) -> out.put(k, g.preGame() && !g.tip().isAfter(now) ? new Game(g.eventSuffix(), g.away(), g.home(), g.tip(), "in") : g));
        return Map.copyOf(out);
    }

    /**
     * One date's games (a US Eastern calendar date), cached 60 s for today and tomorrow, 6 h for past dates. Used by
     * the page's night timeline: it asks for a past night as readily as tonight.
     */
    public Map<String, Game> scoreboard(LocalDate date, Instant now) throws IOException {
        // Tonight by the night rule (a night runs until 6 AM Eastern), not by calendar date: at 12:30 AM the night
        // still in progress must keep the short cache.
        LocalDate today = now.minusSeconds(KalshiContext.NIGHT_BOUNDARY_HOURS * 3600).atZone(ET).toLocalDate();
        Duration ttl = date.isBefore(today) ? PAST_SCOREBOARD_CACHE : CACHE;
        Cached<Map<String, Game>> c = scoreboards.get(date);
        if (c != null && c.at().plus(ttl).isAfter(now)) return c.value();
        Map<String, Game> out = Map.copyOf(parseScoreboard(get("/scoreboard?dates=" + date.format(ESPN_DATE))));
        if (scoreboards.size() > 60) scoreboards.clear();
        scoreboards.put(date, new Cached<>(now, out));
        return out;
    }

    /** ESPN's NBA news feed, newest first, cached 120 s. */
    public List<Headline> headlines(Instant now) throws IOException {
        Cached<List<Headline>> c = headlines;
        if (c != null && c.at().plus(HEADLINES_CACHE).isAfter(now)) return c.value();
        List<Headline> out = parseHeadlines(get("/news?limit=50"));
        headlines = new Cached<>(now, out);
        return out;
    }

    /** Every listed injury, keyed by {@link #normName}. */
    public Map<String, Injury> injuries(Instant now) throws IOException {
        Cached<Map<String, Injury>> c = injuries;
        if (c != null && c.at().plus(CACHE).isAfter(now)) return c.value();
        Map<String, Injury> out = parseInjuries(get("/injuries"));
        injuries = new Cached<>(now, out);
        return out;
    }

    static Map<String, Game> parseScoreboard(JsonNode body) {
        Map<String, Game> out = new HashMap<>();
        for (JsonNode e : body.path("events")) {
            JsonNode comp = e.path("competitions").path(0);
            String away = null, home = null;
            for (JsonNode t : comp.path("competitors")) {
                String code = kalshiCode(t.path("team").path("abbreviation").asText(""));
                if ("home".equals(t.path("homeAway").asText())) home = code;
                else away = code;
            }
            String date = e.path("date").asText("");
            if (away == null || home == null || date.isEmpty()) continue;
            Instant tip = parseEspnInstant(date);
            if (tip == null) continue;
            String suffix = tip.atZone(ET).toLocalDate().format(KALSHI_DATE).toUpperCase(Locale.ROOT) + away + home;
            String state = e.path("status").path("type").path("state").asText("");
            out.put(suffix, new Game(suffix, away, home, tip, state));
        }
        return out;
    }

    static Map<String, Injury> parseInjuries(JsonNode body) {
        Map<String, Injury> out = new HashMap<>();
        for (JsonNode team : body.path("injuries")) {
            for (JsonNode i : team.path("injuries")) {
                String name = i.path("athlete").path("displayName").asText("");
                if (name.isEmpty()) continue;
                String abbr = i.path("athlete").path("team").path("abbreviation").asText("");
                out.put(normName(name), new Injury(name, abbr.isEmpty() ? null : kalshiCode(abbr), i.path("status").asText(""),
                        i.path("shortComment").asText(""), parseEspnInstant(i.path("date").asText(""))));
            }
        }
        return out;
    }

    /**
     * Checked live 2026-12-02: {@code {"articles":[{"headline","description","published":"2026-12-02T15:34:12Z",
     * "links":{"web":{"href"}}}]}}. Items without a headline are dropped; the other three fields may be absent.
     */
    static List<Headline> parseHeadlines(JsonNode body) {
        List<Headline> out = new ArrayList<>();
        for (JsonNode a : body.path("articles")) {
            String headline = a.path("headline").asText("").trim();
            if (headline.isEmpty()) continue;
            String description = a.path("description").asText("").trim();
            String link = a.path("links").path("web").path("href").asText("").trim();
            out.add(new Headline(headline, description.isEmpty() ? null : description,
                    parseEspnInstant(a.path("published").asText("")), link.isEmpty() ? null : link));
        }
        return List.copyOf(out);
    }

    static String kalshiCode(String espn) {
        String up = espn.toUpperCase(Locale.ROOT);
        return ESPN_TO_KALSHI.getOrDefault(up, up);
    }

    /** "Luka Dončić" and "luka doncic" match: accents stripped, lowercase, letters and spaces only. */
    static String normName(String name) {
        String n = Normalizer.normalize(name, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.toLowerCase(Locale.ROOT).replaceAll("[^a-z ]", "").replaceAll("\\s+", " ").trim();
    }

    /** ESPN writes "2026-12-01T00:00Z" (no seconds). */
    static Instant parseEspnInstant(String s) {
        if (s == null || s.isBlank()) return null;
        try {
            return Instant.parse(s);
        } catch (RuntimeException e) {
            try {
                return Instant.parse(s.replace("Z", ":00Z"));
            } catch (RuntimeException e2) {
                return null;
            }
        }
    }

    private JsonNode get(String path) throws IOException {
        String wait = backoff.blocked(clock.get());
        if (wait != null) throw new IOException("ESPN " + wait);
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(15))
                .header("Accept", "application/json").GET().build();
        try {
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            int code = res.statusCode();
            if (RefusalBackoff.isRefusal(code)) backoff.refused(code, clock.get());
            if (code / 100 != 2) throw new IOException("ESPN answered " + code + " for " + path);
            backoff.succeeded();
            return mapper.readTree(res.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("interrupted");
        }
    }
}
