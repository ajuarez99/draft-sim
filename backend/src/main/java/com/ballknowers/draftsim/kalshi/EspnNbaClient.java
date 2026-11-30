package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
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

    /**
     * ESPN abbreviation -> Kalshi code, only where they differ. NO/SA/WSH were confirmed against both feeds on
     * 2026-11-30. GS/NY/UTAH are GUESSES (none of those teams had props that night): a wrong guess shows up on the page
     * as an unmatched Kalshi team, and that team is simply not watched.
     */
    static final Map<String, String> ESPN_TO_KALSHI = Map.of(
            "NO", "NOP", "SA", "SAS", "WSH", "WAS", "GS", "GSW", "NY", "NYK", "UTAH", "UTA");

    private final String base;
    private final HttpClient http;
    private final ObjectMapper mapper;

    private volatile Cached<Map<String, Game>> games;
    private volatile Cached<Map<String, Injury>> injuries;

    private record Cached<T>(Instant at, T value) {}

    /** {@code state}: ESPN's pre / in / post. */
    public record Game(String eventSuffix, String away, String home, Instant tip, String state) {
        public boolean preGame() {
            return "pre".equals(state);
        }
    }

    public record Injury(String player, String status, String comment, Instant date) {}

    public EspnNbaClient(@Value("${draftsim.kalshi.espn-base-url:https://site.api.espn.com/apis/site/v2/sports/basketball/nba}") String base,
                         ObjectMapper mapper) {
        this.base = base;
        this.mapper = mapper;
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
        for (LocalDate d : List.of(today, today.plusDays(1))) {
            out.putAll(parseScoreboard(get("/scoreboard?dates=" + d.format(ESPN_DATE))));
        }
        games = new Cached<>(now, Map.copyOf(out));
        return games.value();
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
                out.put(normName(name), new Injury(name, i.path("status").asText(""),
                        i.path("shortComment").asText(""), parseEspnInstant(i.path("date").asText(""))));
            }
        }
        return out;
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
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(15))
                .header("Accept", "application/json").GET().build();
        try {
            HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() / 100 != 2) throw new IOException("ESPN answered " + res.statusCode() + " for " + path);
            return mapper.readTree(res.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("interrupted");
        }
    }
}
