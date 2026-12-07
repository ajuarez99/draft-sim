package com.ballknowers.draftsim.kalshi;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RefusalBackoffTest {

    private static final Instant T0 = Instant.parse("2026-12-07T19:00:00Z");

    @Test
    void waitsDoubleAfterEachRefusalUpToTheCap() {
        RefusalBackoff b = new RefusalBackoff();
        assertThat(b.blocked(T0)).isNull();

        b.refused(403, T0);
        assertThat(b.until()).isEqualTo(T0.plusSeconds(30));
        assertThat(b.blocked(T0.plusSeconds(29))).contains("answered 403 1 time");
        assertThat(b.blocked(T0.plusSeconds(30))).isNull();

        // Each refusal below arrives once the previous wait is over, so it counts.
        Instant t = T0.plusSeconds(30);
        b.refused(403, t);
        assertThat(b.until()).isEqualTo(t.plusSeconds(60));
        for (int i = 0; i < 30; i++) {
            t = b.until();
            b.refused(403, t);
        }
        assertThat(b.until()).isEqualTo(t.plus(RefusalBackoff.MAX));
        assertThat(b.blocked(t)).contains("32 times in a row");
    }

    @Test
    void aRefusalThatArrivesWhileAlreadyBlockedDoesNotCountAgain() {
        RefusalBackoff b = new RefusalBackoff();
        b.refused(403, T0);
        // A request that was in flight when the backoff was armed comes back refused too.
        b.refused(403, T0.plusSeconds(2));
        b.refused(429, T0.plusSeconds(5));
        assertThat(b.until()).isEqualTo(T0.plusSeconds(30));
        assertThat(b.blocked(T0.plusSeconds(6))).contains("answered 403 1 time");
    }

    @Test
    void oneSuccessResetsIt() {
        RefusalBackoff b = new RefusalBackoff();
        b.refused(429, T0);
        b.refused(429, T0.plusSeconds(31));
        b.succeeded();
        assertThat(b.blocked(T0)).isNull();
        b.refused(429, T0);
        assertThat(b.until()).isEqualTo(T0.plusSeconds(30));
    }

    @Test
    void onlyForbiddenAndRateLimitedCount() {
        assertThat(RefusalBackoff.isRefusal(403)).isTrue();
        assertThat(RefusalBackoff.isRefusal(429)).isTrue();
        assertThat(RefusalBackoff.isRefusal(500)).isFalse();
        assertThat(RefusalBackoff.isRefusal(502)).isFalse();
        assertThat(RefusalBackoff.isRefusal(503)).isFalse();
        assertThat(RefusalBackoff.isRefusal(404)).isFalse();
        assertThat(RefusalBackoff.isRefusal(200)).isFalse();
    }

    // ---- The real client against a local server ----------------------------------------------------------------------

    private static final String SCOREBOARD = """
            {"events":[
              {"date":"2026-12-07T23:30Z","status":{"type":{"state":"pre"}},
               "competitions":[{"competitors":[{"homeAway":"home","team":{"abbreviation":"DET"}},{"homeAway":"away","team":{"abbreviation":"DEN"}}]}]},
              {"date":"2026-12-08T00:30Z","status":{"type":{"state":"pre"}},
               "competitions":[{"competitors":[{"homeAway":"home","team":{"abbreviation":"LAL"}},{"homeAway":"away","team":{"abbreviation":"BOS"}}]}]}
            ]}""";

    /** A server whose answer per path is chosen by the test; counts requests. */
    private static HttpServer server(AtomicInteger hits, List<String> agents, Function<String, Integer> statusFor) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            hits.incrementAndGet();
            agents.add(ex.getRequestHeaders().getFirst("User-Agent"));
            int status = statusFor.apply(ex.getRequestURI().getPath());
            byte[] body = (status == 200 ? SCOREBOARD : "{}").getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(status, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        server.start();
        return server;
    }

    private static String url(HttpServer s) {
        return "http://127.0.0.1:" + s.getAddress().getPort();
    }

    /** One request goes out, the next tick asks nobody. */
    @Test
    void espnClientStopsAskingAfterARefusal() throws IOException {
        AtomicInteger hits = new AtomicInteger();
        List<String> agents = new CopyOnWriteArrayList<>();
        AtomicReference<Instant> clock = new AtomicReference<>(T0);
        HttpServer server = server(hits, agents, path -> 403);
        try {
            EspnNbaClient espn = new EspnNbaClient(url(server), new ObjectMapper(), clock::get);
            assertThatThrownBy(() -> espn.games(T0)).hasMessageContaining("ESPN answered 403");
            assertThat(hits.get()).isEqualTo(1);
            // No crawler-style agent: ESPN answers 403 to one (measured 2026-12-07).
            assertThat(agents).allSatisfy(a -> assertThat(a).doesNotContain("+http"));

            // The next detector tick, 10 s on: refused without a request.
            clock.set(T0.plusSeconds(10));
            assertThatThrownBy(() -> espn.games(T0.plusSeconds(10))).hasMessageContaining("not asking again until");
            assertThat(hits.get()).isEqualTo(1);

            // After the wait it asks again.
            clock.set(T0.plusSeconds(31));
            assertThatThrownBy(() -> espn.games(T0.plusSeconds(31))).hasMessageContaining("ESPN answered 403");
            assertThat(hits.get()).isEqualTo(2);
        } finally {
            server.stop(0);
        }
    }

    /** CR-03: a 5xx on a page-only endpoint is not a refusal and must not block the detector's scoreboard read. */
    @Test
    void aServerErrorOnNewsDoesNotBlockTheScoreboard() throws IOException {
        AtomicInteger hits = new AtomicInteger();
        HttpServer server = server(hits, new CopyOnWriteArrayList<>(), path -> path.endsWith("/news") ? 502 : 200);
        try {
            EspnNbaClient espn = new EspnNbaClient(url(server), new ObjectMapper(), () -> T0);
            assertThatThrownBy(() -> espn.headlines(T0)).hasMessageContaining("ESPN answered 502");
            // Not armed: the next call sends a request instead of being refused locally.
            assertThatThrownBy(() -> espn.headlines(T0.plusSeconds(1))).hasMessageContaining("ESPN answered 502");
            assertThat(hits.get()).isEqualTo(2);
            assertThat(espn.games(T0)).isNotEmpty();
        } finally {
            server.stop(0);
        }
    }

    /** CR-04: while the scoreboard is refused, the last good games serve for up to 10 minutes, and a tipped-off game is not pre-game. */
    @Test
    void gamesFallBackToTheLastGoodReadForTenMinutesAndFailClosedPastTip() throws IOException {
        AtomicInteger hits = new AtomicInteger();
        AtomicInteger status = new AtomicInteger(200);
        AtomicReference<Instant> clock = new AtomicReference<>(Instant.parse("2026-12-07T23:29:00Z"));
        HttpServer server = server(hits, new CopyOnWriteArrayList<>(), path -> status.get());
        try {
            EspnNbaClient espn = new EspnNbaClient(url(server), new ObjectMapper(), clock::get);
            Instant first = clock.get();
            Map<String, EspnNbaClient.Game> fresh = espn.games(first);
            assertThat(fresh).hasSize(2);
            assertThat(fresh.values()).allSatisfy(g -> assertThat(g.preGame()).isTrue());

            // ESPN starts refusing; 90 s on the cache has expired, so it asks, is refused, and serves the old read.
            status.set(403);
            Instant t1 = first.plusSeconds(90);
            clock.set(t1);
            int before = hits.get();
            Map<String, EspnNbaClient.Game> stale = espn.games(t1);
            assertThat(hits.get()).isGreaterThan(before);
            assertThat(stale).hasSize(2);
            // The 6:30 PM game's tip (23:30Z) has passed by t1 (23:30:30Z): not pre-game, though the old read said pre.
            EspnNbaClient.Game tipped = stale.values().stream().filter(g -> g.home().equals("DET")).findFirst().orElseThrow();
            EspnNbaClient.Game later = stale.values().stream().filter(g -> g.home().equals("LAL")).findFirst().orElseThrow();
            assertThat(tipped.preGame()).isFalse();
            assertThat(later.preGame()).isTrue();

            // Blocked now: no request goes out and the fallback still serves.
            Instant t2 = first.plusSeconds(100);
            clock.set(t2);
            int blockedHits = hits.get();
            assertThat(espn.games(t2)).hasSize(2);
            assertThat(hits.get()).isEqualTo(blockedHits);

            // Past 10 minutes from the last good read the fallback expires and the error comes through.
            Instant t3 = first.plus(EspnNbaClient.GAMES_FALLBACK).plusSeconds(1);
            clock.set(t3);
            assertThatThrownBy(() -> espn.games(t3)).isInstanceOf(IOException.class);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void withNoEarlierReadARefusalStillThrows() throws IOException {
        HttpServer server = server(new AtomicInteger(), new CopyOnWriteArrayList<>(), path -> 403);
        try {
            EspnNbaClient espn = new EspnNbaClient(url(server), new ObjectMapper(), () -> T0);
            assertThatThrownBy(() -> espn.games(T0)).isInstanceOf(IOException.class);
        } finally {
            server.stop(0);
        }
    }

}
