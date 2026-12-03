plugins {
    java
    id("org.springframework.boot") version "3.5.5"
    id("io.spring.dependency-management") version "1.1.7"
}

group = "com.ballknowers"
version = "0.0.1-SNAPSHOT"

java {
    toolchain { languageVersion = JavaLanguageVersion.of(21) }
}

repositories { mavenCentral() }

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("org.springframework.boot:spring-boot-starter-jdbc")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    implementation("org.flywaydb:flyway-core")
    implementation("org.flywaydb:flyway-database-postgresql")
    implementation("org.postgresql:postgresql") // compile-time: CopyManager for the historical import (spec 053 F3)
    // specs/020-ai-weekly-recap: the only paid outbound dependency. Inert unless
    // draftsim.recap.enabled AND a non-blank ANTHROPIC_API_KEY (RecapEnabledCondition).
    implementation("com.anthropic:anthropic-java:2.68.0")
    // The NBA publishes its official injury report as a PDF only (claude/kalshi-official-injury-report.md).
    implementation("org.apache.pdfbox:pdfbox:3.0.8")

    annotationProcessor("org.springframework.boot:spring-boot-configuration-processor")

    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.withType<Test> {
    useJUnitPlatform()
    // specs/009-auto-data-refresh R12: no test may trigger a background refresh by visiting a page.
    systemProperty("refresh.on-visit.enabled", "false")
    // claude/audit-2026-09-28/01: a known admin token for the test JVM, so an IT can present it
    // (see TestAdmin). A blank ADMIN_TOKEN in a dev shell would otherwise disable admin and make
    // the suite depend on the environment. A test that wants admin disabled overrides this with a blank.
    systemProperty("draftsim.admin.token", "it-admin-token")
    // The Kalshi news detector polls Kalshi and ESPN from the moment the app is ready; no test should.
    systemProperty("draftsim.kalshi.auto-detect.enabled", "false")
    // Every distinct @SpringBootTest configuration caches its own context, and each context opens a
    // Hikari pool of DB_POOL_SIZE (default 10) that stays open for the whole JVM. Postgres's default
    // max_connections is 100, so around ten cached contexts starve the rest -- which shows up as a
    // silent SKIP (each IT's @BeforeAll assumption fails to connect), not a failure. Measured
    // 2026-09-29: adding three contexts here took 74 ITs from run to skipped. A small pool is plenty
    // for a test JVM.
    systemProperty("spring.datasource.hikari.maximum-pool-size", "3")
    // spec 025 SC-004: -DregenBaseline=true rewrites Spec025SimBaselineTest's frozen sequence.
    // Forwarded explicitly because -D on gradlew reaches the Gradle JVM, not the forked test JVM.
    systemProperty("regenBaseline", System.getProperty("regenBaseline") ?: "")
    // spec 025 T016: -DregenFixture=true rewrites web/src/__fixtures__/nba-lineup-parity.json.
    systemProperty("regenFixture", System.getProperty("regenFixture") ?: "")
    // The fixture is read by the test, so declare it an input; otherwise editing it leaves the test UP-TO-DATE.
    inputs.files(fileTree("../web/src/__fixtures__") { include("nba-lineup-parity.json") })
}
