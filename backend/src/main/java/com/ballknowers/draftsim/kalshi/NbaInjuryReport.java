package com.ballknowers.draftsim.kalshi;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;

import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One parsed NBA official injury report (claude/kalshi-official-injury-report.md). The PDF has no table structure, so
 * this reads text positions, groups them into lines by baseline, splits a line into cells at wide x gaps, and classifies
 * each cell by what it says, not by which column it sits in (pages after the first have no header and shift x).
 */
public record NbaInjuryReport(LocalDateTime reportAt, List<Row> rows, List<NotSubmitted> notSubmitted) {

    /** A team that has not filed for one game date. The report prints it in place of that team's player rows. */
    public record NotSubmitted(LocalDate gameDate, String team) {}

    /** {@code tipEt}: the report prints a 12-hour time with no AM/PM; see {@link #parseTip}. */
    public record Row(LocalDate gameDate, LocalTime tipEt, String matchup, String team, String player, String status,
                      String reason) {}

    /** Full team name to the code the matchups and Kalshi events use. */
    static final Map<String, String> TEAM_CODES = Map.ofEntries(
            Map.entry("Atlanta Hawks", "ATL"), Map.entry("Boston Celtics", "BOS"), Map.entry("Brooklyn Nets", "BKN"),
            Map.entry("Charlotte Hornets", "CHA"), Map.entry("Chicago Bulls", "CHI"),
            Map.entry("Cleveland Cavaliers", "CLE"), Map.entry("Dallas Mavericks", "DAL"),
            Map.entry("Denver Nuggets", "DEN"), Map.entry("Detroit Pistons", "DET"),
            Map.entry("Golden State Warriors", "GSW"), Map.entry("Houston Rockets", "HOU"),
            Map.entry("Indiana Pacers", "IND"), Map.entry("LA Clippers", "LAC"), Map.entry("Los Angeles Clippers", "LAC"),
            Map.entry("Los Angeles Lakers", "LAL"), Map.entry("Memphis Grizzlies", "MEM"), Map.entry("Miami Heat", "MIA"),
            Map.entry("Milwaukee Bucks", "MIL"), Map.entry("Minnesota Timberwolves", "MIN"),
            Map.entry("New Orleans Pelicans", "NOP"), Map.entry("New York Knicks", "NYK"),
            Map.entry("Oklahoma City Thunder", "OKC"), Map.entry("Orlando Magic", "ORL"),
            Map.entry("Philadelphia 76ers", "PHI"), Map.entry("Phoenix Suns", "PHX"),
            Map.entry("Portland Trail Blazers", "POR"), Map.entry("Sacramento Kings", "SAC"),
            Map.entry("San Antonio Spurs", "SAS"), Map.entry("Toronto Raptors", "TOR"), Map.entry("Utah Jazz", "UTA"),
            Map.entry("Washington Wizards", "WAS"));

    static final Set<String> STATUSES = Set.of("Out", "Doubtful", "Questionable", "Probable", "Available");

    private static final Pattern DATE = Pattern.compile("(\\d\\d)/(\\d\\d)/(\\d{4})");
    private static final Pattern TIME = Pattern.compile("(\\d\\d):(\\d\\d) \\(ET\\)");
    private static final Pattern MATCHUP = Pattern.compile("[A-Z]{2,4}@[A-Z]{2,4}");
    private static final Pattern TITLE = Pattern.compile("Report:\\s*(\\d\\d)/(\\d\\d)/(\\d\\d)\\s+(\\d\\d):(\\d\\d)\\s*(AM|PM)");
    private static final Pattern PAGE = Pattern.compile("Page \\d+ of \\d+");
    private static final DateTimeFormatter TITLE_FMT = DateTimeFormatter.ofPattern("MM/dd/yy hh:mm a", Locale.ENGLISH);

    /** A gap wider than this many average character widths starts a new cell. ARBITRARY: columns here are 15+ pt apart, a word space is ~2 pt. */
    static final double CELL_GAP_CHARS = 2.0;
    /** Glyphs whose baselines are within this many points are one line. ARBITRARY. */
    static final double SAME_LINE_PT = 2.0;

    public static NbaInjuryReport parse(byte[] pdf) throws IOException {
        List<Line> lines = new ArrayList<>();
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            Collector c = new Collector();
            c.setSortByPosition(true);
            c.getText(doc);
            lines.addAll(c.lines());
        }
        return fromLines(lines);
    }

    /** One text line: its page, its baseline y, and its cells left to right. */
    record Line(int page, double y, List<String> cells) {
        String joined() {
            return String.join(" ", cells);
        }
    }

    /** What a line's cells add up to. A wrapped reason sits on lines ABOVE and BELOW its row's player/status line. */
    private static boolean isStructural(String cell) {
        return DATE.matcher(cell).matches() || TIME.matcher(cell).matches() || MATCHUP.matcher(cell).matches()
                || TEAM_CODES.containsKey(cell) || cell.equalsIgnoreCase("NOT YET SUBMITTED") || STATUSES.contains(cell)
                || cell.contains(", ");
    }

    private static boolean isAnchor(Line l) {
        boolean player = false;
        for (String c : l.cells()) {
            if (STATUSES.contains(c) && player) return true;
            if (c.contains(", ") && !isStructural0(c)) player = true;
        }
        return false;
    }

    private static boolean isStructural0(String c) {
        return DATE.matcher(c).matches() || TIME.matcher(c).matches() || MATCHUP.matcher(c).matches() || TEAM_CODES.containsKey(c);
    }

    /** The first words of a reason. A piece that does not start with one is the tail of a reason that began earlier. */
    private static final Pattern REASON_START = Pattern.compile(
            "^(Injury/Illness|G League|Not With Team|Concussion Protocol|Personal Reasons|Return to Competition|League Suspension|Coach|Rest|Suspension|Trade|-$)");

    private static Line lastAnchorBefore(List<Line> anchors, int page) {
        Line best = null;
        for (Line a : anchors) if (a.page() < page) best = a;
        return best;
    }

    /**
     * A reason that wraps over a page break prints its tail at the TOP of the next page, above that page's first row.
     * The nearest-status-line rule hands it to that first row. Pieces above the page's first status line that do not
     * start like a reason are the previous page's last row's, whenever the first row's own text (or the next piece)
     * is what starts a reason. A first row whose reason really begins in a centred line above it keeps that line,
     * because that line starts with a category.
     */
    private static void carryAcrossPageBreaks(List<Line> anchors, Map<Line, List<Line>> pieces) {
        int page = -1;
        for (Line a : anchors) {
            if (a.page() == page) continue;
            page = a.page();
            Line prevLast = lastAnchorBefore(anchors, a.page());
            List<Line> mine = pieces.get(a);
            if (prevLast == null || mine == null) continue;
            mine.sort(Comparator.comparingDouble(Line::y));
            // Only pieces ABOVE the first row can be a previous row's tail, and only the leading ones that do not start a reason.
            while (!mine.isEmpty() && mine.get(0).y() < a.y() && !REASON_START.matcher(mine.get(0).joined()).find()) {
                pieces.computeIfAbsent(prevLast, k -> new ArrayList<>()).add(mine.remove(0));
            }
        }
    }

    private static NbaInjuryReport fromLines(List<Line> all) {
        LocalDateTime reportAt = null;
        List<Line> lines = new ArrayList<>();
        for (Line line : all) {
            String text = line.joined();
            Matcher t = TITLE.matcher(text);
            if (t.find()) {
                if (reportAt == null) {
                    reportAt = LocalDateTime.parse(
                            t.group(1) + "/" + t.group(2) + "/" + t.group(3) + " " + t.group(4) + ":" + t.group(5) + " " + t.group(6),
                            TITLE_FMT);
                }
            } else if (!PAGE.matcher(text).find() && !text.startsWith("Game Date")) {
                lines.add(line);
            }
        }
        if (reportAt == null) throw new IllegalArgumentException("not an NBA injury report: no title line");

        // A line of only unrecognised cells is a piece of a wrapped reason. It belongs to the nearest status line on its
        // page, because the reason column is vertically centred on the row, not top-aligned.
        Map<Line, List<Line>> pieces = new java.util.IdentityHashMap<>();
        List<Line> anchors = lines.stream().filter(NbaInjuryReport::isAnchor).toList();
        List<Line> body = new ArrayList<>();
        for (Line l : lines) {
            boolean fragment = !isAnchor(l) && l.cells().stream().noneMatch(NbaInjuryReport::isStructural);
            if (!fragment) {
                body.add(l);
                continue;
            }
            Line best = null;
            for (Line a : anchors) {
                if (a.page() == l.page() && (best == null || Math.abs(a.y() - l.y()) < Math.abs(best.y() - l.y()))) best = a;
            }
            if (best == null) best = lastAnchorBefore(anchors, l.page());
            if (best != null) pieces.computeIfAbsent(best, k -> new ArrayList<>()).add(l);
        }
        carryAcrossPageBreaks(anchors, pieces);

        LocalDate date = null;
        LocalTime tip = null;
        String matchup = null, team = null;
        List<Row> rows = new ArrayList<>();
        Set<NotSubmitted> notSubmitted = new LinkedHashSet<>();
        for (Line line : body) {
            String player = null, status = null;
            StringBuilder own = new StringBuilder();
            boolean submittedMarker = false;
            for (String cell : line.cells()) {
                Matcher m;
                if (status != null) {
                    // Everything after the status is the reason, whatever it looks like.
                    if (own.length() > 0) own.append(' ');
                    own.append(cell);
                } else if ((m = DATE.matcher(cell)).matches()) {
                    date = LocalDate.of(Integer.parseInt(m.group(3)), Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)));
                } else if ((m = TIME.matcher(cell)).matches()) {
                    tip = parseTip(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)));
                } else if (MATCHUP.matcher(cell).matches()) {
                    matchup = cell;
                } else if (TEAM_CODES.containsKey(cell)) {
                    team = TEAM_CODES.get(cell);
                } else if (cell.equalsIgnoreCase("NOT YET SUBMITTED")) {
                    submittedMarker = true;
                } else if (STATUSES.contains(cell) && player != null) {
                    status = cell;
                } else if (cell.contains(", ") && status == null) {
                    player = cell;
                }
            }
            if (submittedMarker) {
                if (team != null) notSubmitted.add(new NotSubmitted(date, team));
            } else if (status != null) {
                // The row's reason: its own cells, with each wrapped piece, in top-to-bottom order.
                List<Line> mine = new ArrayList<>(pieces.getOrDefault(line, List.of()));
                List<String> parts = new ArrayList<>();
                boolean ownDone = own.length() == 0;
                mine.sort(Comparator.comparingInt(Line::page).thenComparingDouble(Line::y));
                for (Line p : mine) {
                    if (!ownDone && (p.page() > line.page() || (p.page() == line.page() && p.y() > line.y()))) {
                        parts.add(own.toString());
                        ownDone = true;
                    }
                    parts.add(p.joined());
                }
                if (!ownDone) parts.add(own.toString());
                rows.add(new Row(date, tip, matchup, team, displayName(player), status, String.join(" ", parts).trim()));
            }
        }
        return new NbaInjuryReport(reportAt, List.copyOf(rows), List.copyOf(notSubmitted));
    }

    /**
     * The report prints "07:00 (ET)" for a 7 PM tip. Hours 1-11 are read as PM and 12 as noon. ARBITRARY: a morning game
     * (a holiday 11:30 AM tip) would be misread, and nothing here depends on the tip.
     */
    static LocalTime parseTip(int hour, int minute) {
        return LocalTime.of(hour == 12 ? 12 : hour + (hour < 12 ? 12 : 0), minute);
    }

    private static final Pattern COMMA_SUFFIX = Pattern.compile(",\\s*(Jr\\.?|Sr\\.?|II|III|IV|V)$");

    /**
     * "Pippen Jr., Scotty" becomes "Scotty Pippen Jr."; "Udeh, Jr., Ernest" (an older report format) becomes
     * "Ernest Udeh Jr." too. The split is at the LAST ", ". A name with no comma is returned as is.
     */
    static String displayName(String listed) {
        int i = listed.lastIndexOf(", ");
        if (i < 0) return listed.trim();
        String surname = COMMA_SUFFIX.matcher(listed.substring(0, i).trim()).replaceFirst(" $1");
        return (listed.substring(i + 2).trim() + " " + surname).trim();
    }

    /** A name as the diff compares it: lowercase, letters and digits only, no Jr/Sr/II/III/IV suffix. */
    static String nameKey(String name) {
        StringBuilder sb = new StringBuilder();
        for (String w : name.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9\\s]", " ").trim().split("\\s+")) {
            if (!w.isEmpty() && !Set.of("jr", "sr", "ii", "iii", "iv").contains(w)) sb.append(w).append(' ');
        }
        return sb.toString().trim();
    }

    /** Collects each page's positioned glyphs and turns them into lines of cells. */
    private static final class Collector extends PDFTextStripper {
        private final List<Line> out = new ArrayList<>();
        private final List<TextPosition> page = new ArrayList<>();

        Collector() throws IOException {
            super();
        }

        List<Line> lines() {
            return out;
        }

        @Override
        protected void writeString(String text, List<TextPosition> positions) {
            page.addAll(positions);
        }

        @Override
        protected void endPage(org.apache.pdfbox.pdmodel.PDPage p) {
            flushPage();
        }

        private void flushPage() {
            List<TextPosition> sorted = new ArrayList<>(page);
            page.clear();
            sorted.sort(Comparator.comparingDouble(TextPosition::getYDirAdj));
            List<List<TextPosition>> grouped = new ArrayList<>();
            for (TextPosition tp : sorted) {
                if (tp.getUnicode() == null || tp.getUnicode().isBlank() && tp.getWidthDirAdj() <= 0) continue;
                List<TextPosition> last = grouped.isEmpty() ? null : grouped.get(grouped.size() - 1);
                if (last != null && Math.abs(last.get(0).getYDirAdj() - tp.getYDirAdj()) <= SAME_LINE_PT) last.add(tp);
                else {
                    List<TextPosition> n = new ArrayList<>();
                    n.add(tp);
                    grouped.add(n);
                }
            }
            for (List<TextPosition> g : grouped) {
                g.sort(Comparator.comparingDouble(TextPosition::getXDirAdj));
                out.add(new Line(getCurrentPageNo(), g.get(0).getYDirAdj(), cells(g)));
            }
        }

        private static List<String> cells(List<TextPosition> g) {
            double sum = 0;
            int n = 0;
            for (TextPosition tp : g) {
                if (!tp.getUnicode().isBlank()) {
                    sum += tp.getWidthDirAdj();
                    n++;
                }
            }
            double avg = n == 0 ? 4 : sum / n;
            List<String> cells = new ArrayList<>();
            StringBuilder cur = new StringBuilder();
            double prevEnd = Double.NaN;
            for (TextPosition tp : g) {
                String u = tp.getUnicode();
                double gap = Double.isNaN(prevEnd) ? 0 : tp.getXDirAdj() - prevEnd;
                if (!Double.isNaN(prevEnd) && gap > CELL_GAP_CHARS * avg) {
                    flush(cells, cur);
                } else if (!Double.isNaN(prevEnd) && gap > 0.25 * avg && cur.length() > 0 && cur.charAt(cur.length() - 1) != ' ') {
                    cur.append(' ');
                }
                cur.append(u);
                prevEnd = tp.getXDirAdj() + tp.getWidthDirAdj();
            }
            flush(cells, cur);
            return cells;
        }

        private static void flush(List<String> cells, StringBuilder cur) {
            String s = cur.toString().replaceAll("\\s+", " ").trim();
            if (!s.isEmpty()) cells.add(s);
            cur.setLength(0);
        }
    }
}
