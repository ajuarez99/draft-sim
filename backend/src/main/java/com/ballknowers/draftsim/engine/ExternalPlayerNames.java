package com.ballknowers.draftsim.engine;

import com.ballknowers.draftsim.store.JsonUtil;
import com.ballknowers.draftsim.store.LeagueTransactionRepository;
import com.ballknowers.draftsim.store.PlatformPlayerLinkRepository;

import java.util.*;

/**
 * The one home of the {@code espn:<id>} player-key lookup (spec 035 F10, spec 080 F12): the
 * platform's own name for a player the matcher refused, so a traded or added unmatched player is
 * named instead of "Unknown player". Empty for every Sleeper league.
 */
final class ExternalPlayerNames {
    static final String ESPN_KEY_PREFIX = "espn:";

    private ExternalPlayerNames() {}

    /** One lookup for a whole season's rows. {@code sportCode} is {@code Sport.code()}. */
    static Map<String, PlatformPlayerLinkRepository.Link> espnLinks(
            List<LeagueTransactionRepository.Row> rows, PlatformPlayerLinkRepository links, String sportCode) {
        Set<String> espnIds = new LinkedHashSet<>();
        for (LeagueTransactionRepository.Row r : rows) {
            for (String json : Arrays.asList(r.addsJson(), r.dropsJson())) {
                for (String k : readIdMap(json).keySet()) {
                    if (k.startsWith(ESPN_KEY_PREFIX)) espnIds.add(k.substring(ESPN_KEY_PREFIX.length()));
                }
            }
        }
        return espnIds.isEmpty() ? Map.of() : links.find("ESPN", sportCode, espnIds);
    }

    /** {@code espn:<id>} to the platform's name for him. */
    static Map<String, String> names(Map<String, PlatformPlayerLinkRepository.Link> espnLinks) {
        Map<String, String> out = new HashMap<>();
        espnLinks.forEach((id, link) -> out.put(ESPN_KEY_PREFIX + id, link.externalName()));
        return out;
    }

    private static Map<String, Object> readIdMap(String json) {
        if (json == null || json.isBlank()) return Map.of();
        try {
            return JsonUtil.readMap(json);
        } catch (RuntimeException e) {
            return Map.of();
        }
    }
}
