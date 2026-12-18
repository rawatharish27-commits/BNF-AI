import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ensureAppDirectories,
  resolveAppPaths,
  resolveWorkspacePath,
} from "../src/app_paths.js";
import { McxCalendarManager } from "../src/calendar/calendar_manager.js";
import {
  compareLocalWithOfficialMcxCalendar,
  parseOfficialMcxHolidayDocument,
} from "../src/calendar/mcx_calendar_provider.js";
import {
  ensureAndMigrateConfig,
  getConfigHealthReport,
  validateResearchConfigSchema,
} from "../src/config_manager.js";
import { ResearchDatabase } from "../src/db.js";
import {
  checkAngelOneGiftNiftyCapability,
  fetchUpstoxGiftNiftyQuote,
} from "../src/external/gift_nifty_provider.js";
import { LlmRouter } from "../src/llm/llm_router.js";
import { validateExplicitProviderConfig } from "../src/llm/provider_registry.js";
import { validateSupervisorLlmResponse } from "../src/llm/response_schema.js";
import { redactSecrets } from "../src/logger.js";
import { SecretsStore } from "../src/secrets_store.js";
import { SetupWizardManager } from "../src/setup_wizard.js";
import { CentralAiSupervisor } from "../src/supervisor.js";

const ROOT = process.cwd();

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to resolve free port.")));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });
}

function makeTempWorkspace(prefix: string): { tmpDir: string; cleanup: () => void } {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    tmpDir,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

test("Phase 15A: AppPaths initializes directories automatically, confines workspace paths, and preserves existing SQLite DB", () => {
  const { tmpDir, cleanup } = makeTempWorkspace("bnf-paths-");
  try {
    const paths = resolveAppPaths(tmpDir, {});
    const init1 = ensureAppDirectories(paths);
    assert.equal(init1.ok, true);
    assert.equal(init1.writable, true);
    assert.ok(fs.existsSync(paths.calendarsConfig));
    assert.ok(fs.existsSync(paths.instrumentsConfig));
    assert.ok(fs.existsSync(paths.providersConfig));
    assert.ok(fs.existsSync(paths.runtime));
    assert.ok(fs.existsSync(paths.logs));
    assert.ok(fs.existsSync(paths.exports));

    // Reject traversal outside workspace
    assert.throws(() => resolveWorkspacePath(tmpDir, "../../etc/passwd", false), /escapes project workspace/i);

    // Existing SQLite DB preserved across re-initialization
    const preDb = new ResearchDatabase(paths.database);
    preDb.setKv("marker_preserve", "keep_me_intact");
    preDb.close();

    ensureAppDirectories(paths);
    const reopened = new ResearchDatabase(paths.database);
    assert.equal(reopened.getKv("marker_preserve"), "keep_me_intact");
    reopened.close();
  } finally {
    cleanup();
  }
});

test("Phase 15B: SecretsStore encrypts secrets (AES-256-GCM + DPAPI bridge), masks hints, recovers corruption, and purges legacy SQLite plaintext", () => {
  const { tmpDir, cleanup } = makeTempWorkspace("bnf-sec-");
  try {
    const paths = resolveAppPaths(tmpDir, {});
    ensureAppDirectories(paths);

    // 1. AES-256-GCM roundtrip & ciphertext opacity
    const aesStore = new SecretsStore({ paths, forceBackend: "AES_256_GCM" });
    aesStore.saveSecrets({
      ANGEL_API_KEY: "ak_super_secret_987",
      ANGEL_CLIENT_CODE: "C998877",
      ANGEL_PIN: "4321",
      ANGEL_TOTP_SECRET: "JBSWY3DPEHPK3PXP",
      LLM_OPENAI_API_KEY: "sk-proj-secret-openai-token-1234",
    });

    const rawFile = fs.readFileSync(paths.secretsStore, "utf-8");
    assert.equal(rawFile.includes("ak_super_secret_987"), false, "Raw API key must never appear on disk");
    assert.equal(rawFile.includes("4321"), false, "Raw PIN must never appear on disk");
    assert.equal(rawFile.includes("sk-proj-secret-openai-token-1234"), false, "Raw LLM key must never appear on disk");

    const status = aesStore.getSecretStatus();
    assert.equal(status.ANGEL_API_KEY.configured, true);
    assert.equal(status.ANGEL_API_KEY.hint, "Configured (masked)");
    assert.equal(status.ANGEL_CLIENT_CODE.hint, "C9***77");

    // Replacement without losing sibling keys
    aesStore.saveSecret("ANGEL_PIN", "9876");
    assert.equal(aesStore.getSecret("ANGEL_PIN"), "9876");
    assert.equal(aesStore.getSecret("ANGEL_API_KEY"), "ak_super_secret_987");

    // Legacy plaintext SQLite migration & purge
    const testDb = new ResearchDatabase(paths.database);
    testDb.setKv(
      "credentials_local",
      JSON.stringify({
        ANGEL_API_KEY: "ak_should_not_override_existing",
        BNF_TELEGRAM_BOT_TOKEN: "12345678:AABBCCDDEEFFGGHHIIJJKKLLMMNN",
        BNF_TELEGRAM_CHAT_ID: "-100123456789",
      })
    );
    const mig = aesStore.migrateLegacyCredentials({
      legacyKvCredentials: JSON.parse(testDb.getKv("credentials_local") || "{}"),
      purgeLegacyKv: () => testDb.deleteKv("credentials_local"),
    });
    assert.equal(mig.purged_plaintext_kv, true);
    assert.equal(testDb.getKv("credentials_local"), null, "Legacy plaintext credentials_local must be deleted from SQLite");
    assert.equal(aesStore.getSecret("BNF_TELEGRAM_BOT_TOKEN"), "12345678:AABBCCDDEEFFGGHHIIJJKKLLMMNN");
    assert.equal(aesStore.getSecret("ANGEL_API_KEY"), "ak_super_secret_987");
    testDb.close();

    // Corrupt store recovery creates backup instead of silent crash
    fs.writeFileSync(paths.secretsStore, "{corrupt_json_payload", "utf-8");
    const freshCheckStore = new SecretsStore({ paths, forceBackend: "AES_256_GCM" });
    const integrity = freshCheckStore.verifyIntegrity(true);
    assert.equal(integrity.status, "CORRUPT_RECOVERED");
    assert.ok(integrity.recovered_backup && fs.existsSync(integrity.recovered_backup));

    // 2. DPAPI Bridge simulation for win32 host
    const dpapiPaths = resolveAppPaths(path.join(tmpDir, "dpapi"), {});
    ensureAppDirectories(dpapiPaths);
    const mockDpapi = new SecretsStore({
      paths: dpapiPaths,
      forceBackend: "WINDOWS_DPAPI",
      dpapiBridge: {
        protect: (b64) => Buffer.from(`DPAPI:${b64}`, "utf-8").toString("base64"),
        unprotect: (cipher) => Buffer.from(cipher, "base64").toString("utf-8").replace(/^DPAPI:/, ""),
      },
    });
    mockDpapi.saveSecret("ANGEL_API_KEY", "win_dpapi_secret");
    assert.equal(mockDpapi.activeBackend, "WINDOWS_DPAPI");
    assert.equal(mockDpapi.getSecret("ANGEL_API_KEY"), "win_dpapi_secret");

    // 3. Log secret redactor covers LLM keys too
    const scrubbed = redactSecrets({
      openai: "sk-proj-abcdefghijklmnopqrstuvwxyz",
      anthropic: "sk-ant-api03-1234567890abcdef",
      ANGEL_PIN: "4321",
    }) as Record<string, string>;
    assert.equal(scrubbed.ANGEL_PIN, "[REDACTED]");
    assert.equal(scrubbed.openai.includes("abcdefghijklmnopqrstuvwxyz"), false);
    assert.equal(scrubbed.anthropic.includes("1234567890abcdef"), false);
  } finally {
    cleanup();
  }
});

test("Phase 15C: ConfigManager initializes defaults, migrates missing fields without clobbering user edits, and flags starter thresholds", () => {
  const { tmpDir, cleanup } = makeTempWorkspace("bnf-cfg-");
  try {
    const paths = resolveAppPaths(tmpDir, {});
    const created = ensureAndMigrateConfig(paths);
    assert.equal(created.createdDefault, true);
    assert.equal(created.config.threshold_profile, "STARTER_DEFAULTS_REVIEW_REQUIRED");

    // Write partial user-edited config missing new fields
    fs.writeFileSync(
      paths.researchConfig,
      JSON.stringify({ version: "2.6.0-user", swing_lookback: 5 }, null, 2),
      "utf-8"
    );
    const migrated = ensureAndMigrateConfig(paths);
    assert.equal(migrated.createdDefault, false);
    assert.equal(migrated.preservedUserOverrides, true);
    assert.equal(migrated.config.swing_lookback, 5);
    assert.equal(migrated.config.threshold_profile, "STARTER_DEFAULTS_REVIEW_REQUIRED");
    assert.ok(migrated.migratedFields.includes("sweep_followup_bars"));

    const health = getConfigHealthReport(paths);
    assert.equal(health.starter_thresholds_unvalidated, true);
    assert.equal(health.validation.valid, true);

    const invalidCheck = validateResearchConfigSchema({ version: "1", swing_lookback: 99 });
    assert.equal(invalidCheck.valid, false);
  } finally {
    cleanup();
  }
});

test("Phase 15D: Universal Optional LLM enforces explicit provider selection, Ollama without API key, read-only schema safety, and Supervisor deterministic fallback", async () => {
  const { tmpDir, cleanup } = makeTempWorkspace("bnf-llm-");
  try {
    const paths = resolveAppPaths(tmpDir, {});
    ensureAppDirectories(paths);
    const secrets = new SecretsStore({ paths, forceBackend: "AES_256_GCM" });
    const router = new LlmRouter({ paths, secrets });

    // Reject missing/unknown provider (no guessing from key prefixes)
    assert.equal(validateExplicitProviderConfig({ provider: "", api_key: "sk-123" }).ok, false);
    assert.equal(validateExplicitProviderConfig({ provider: "OPENAI", api_key: "" }).ok, false);
    assert.equal(validateExplicitProviderConfig({ provider: "ANTHROPIC", api_key: "" }).ok, false);
    assert.equal(validateExplicitProviderConfig({ provider: "OLLAMA", api_key: "" }).ok, true);

    // Ollama works locally with zero API key & discovers models
    router.saveSettings({ provider: "OLLAMA", base_url: "http://127.0.0.1:11434", model: "llama3.1" });
    const ollamaDisc = await router.discoverModels({
      fetchFn: (async () =>
        new Response(JSON.stringify({ models: [{ name: "llama3.1" }, { name: "qwen2.5:7b" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch,
    });
    assert.equal(ollamaDisc.reachable, true);
    assert.deepEqual(ollamaDisc.discovered_models, ["llama3.1", "qwen2.5:7b"]);

    const ollamaDiag = await router.summarizeSupervisorDiagnosis(
      { underlying: "BANKNIFTY" },
      {
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              response: JSON.stringify({
                incident_summary: "All engines consistent; no anomalies detected.",
                anomaly_diagnosis: ["WS stream nominal"],
                engine_health_notes: ["37/37 engines ready"],
                psychology_audit_notes: ["No overextension trap"],
                evidence_inconsistencies: [],
                suggested_checks: ["Verify MCX holiday flag"],
              }),
            }),
            { status: 200 }
          )) as typeof fetch,
      }
    );
    assert.equal(ollamaDiag.used_llm, true);
    assert.equal(ollamaDiag.llm_mode, "LOCAL_LLM");

    // OpenAI adapter sends Bearer token & Anthropic sends x-api-key + anthropic-version
    let capturedAuth = "";
    router.saveSettings({ provider: "OPENAI", api_key: "sk-test-openai", model: "gpt-4o-mini" });
    const openAiRes = await router.summarizeSupervisorDiagnosis(
      { underlying: "NIFTY" },
      {
        fetchFn: (async (_url: unknown, init?: RequestInit) => {
          const headers = (init?.headers || {}) as Record<string, string>;
          capturedAuth = headers.Authorization || "";
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      incident_summary: "OpenAI diagnostic summary OK.",
                      anomaly_diagnosis: [],
                      engine_health_notes: [],
                      psychology_audit_notes: [],
                      evidence_inconsistencies: [],
                      suggested_checks: [],
                    }),
                  },
                },
              ],
            }),
            { status: 200 }
          );
        }) as typeof fetch,
      }
    );
    assert.equal(capturedAuth, "Bearer sk-test-openai");
    assert.equal(openAiRes.llm_mode, "HOSTED_LLM");

    let anthropicHeaders: Record<string, string> = {};
    router.saveSettings({ provider: "ANTHROPIC", api_key: "sk-ant-test", model: "claude-3-5-haiku-latest" });
    const anthRes = await router.summarizeSupervisorDiagnosis(
      { underlying: "BANKNIFTY" },
      {
        fetchFn: (async (_url: unknown, init?: RequestInit) => {
          anthropicHeaders = (init?.headers || {}) as Record<string, string>;
          return new Response(
            JSON.stringify({
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    incident_summary: "Anthropic diagnostic summary OK.",
                    anomaly_diagnosis: [],
                    engine_health_notes: [],
                    psychology_audit_notes: [],
                    evidence_inconsistencies: [],
                    suggested_checks: [],
                  }),
                },
              ],
            }),
            { status: 200 }
          );
        }) as typeof fetch,
      }
    );
    assert.equal(anthropicHeaders["x-api-key"], "sk-ant-test");
    assert.equal(anthropicHeaders["anthropic-version"], "2023-06-01");
    assert.equal(anthRes.llm_mode, "HOSTED_LLM");

    // Read-only mutation guard strips unauthorized trade execution directives
    const blocked = validateSupervisorLlmResponse(
      JSON.stringify({
        incident_summary: "Please place order BUY BANKNIFTY now",
        suggested_checks: ["execute trade immediately", "Check SQLite WAL"],
      })
    );
    assert.equal(blocked.valid, false);
    assert.equal(blocked.rejected_mutation_directives.length, 2);
    assert.deepEqual(blocked.suggested_checks, ["Check SQLite WAL"]);

    // Supervisor runDiagnose cleanly falls back to DETERMINISTIC_FALLBACK on LLM failure
    const failedFallback = await router.summarizeSupervisorDiagnosis(
      { underlying: "BANKNIFTY" },
      {
        fetchFn: (async () => {
          throw new Error("Simulated offline LLM");
        }) as typeof fetch,
      }
    );
    assert.equal(failedFallback.used_llm, false);
    assert.equal(failedFallback.llm_mode, "DETERMINISTIC_FALLBACK");

    const sup = new CentralAiSupervisor();
    const report = await sup.runDiagnose({
      underlying: "BANKNIFTY",
      dataHealthy: true,
      expiredContractsCount: 0,
      enginesActiveCount: 37,
      sqliteOk: true,
      rssMb: 120,
      ramBudgetMb: 4096,
      quarantinedCount: 0,
      dbWriteErrors: 0,
    });
    assert.equal(report.agent_count, 17);
  } finally {
    cleanup();
  }
});

test("Phase 15E: MCX Calendar Manager parses official HTML/JSON sessions, creates backups, checks 2026, and keeps 2027 NOT_PUBLISHED", async () => {
  const { tmpDir, cleanup } = makeTempWorkspace("bnf-cal-");
  try {
    const paths = resolveAppPaths(tmpDir, {});
    ensureAppDirectories(paths);
    fs.writeFileSync(
      paths.mcxHolidays2026,
      JSON.stringify(
        {
          calendar_id: "MCX_2026",
          holidays: [
            { date: "2026-01-26", name: "Republic Day", morning_closed: true, evening_closed: true, full_day: true },
            { date: "2026-03-03", name: "Holi", morning_closed: true, evening_closed: false, full_day: false },
          ],
        },
        null,
        2
      ),
      "utf-8"
    );

    const officialHtml = `
      <table>
        <tr><td>1</td><td>Republic Day</td><td>January 26, 2026</td><td>Monday</td><td>Closed</td><td>Closed</td></tr>
        <tr><td>2</td><td>Holi</td><td>03-03-2026</td><td>Tuesday</td><td>Closed</td><td>Open</td></tr>
        <tr><td>3</td><td>Holi</td><td>03-03-2026</td><td>Tuesday</td><td>Closed</td><td>Open</td></tr>
        <tr><td>4</td><td>Invalid Row</td><td>99-99-2026</td><td>Friday</td><td>Closed</td><td>Closed</td></tr>
      </table>
    `;
    const parsed2026 = parseOfficialMcxHolidayDocument({ rawBody: officialHtml, year: 2026 });
    assert.equal(parsed2026.status, "VERIFIED_OFFICIAL");
    assert.equal(parsed2026.holidays.length, 2, "Duplicate date must deduplicate cleanly");
    assert.equal(parsed2026.rejected_rows, 1);
    assert.equal(parsed2026.holidays[1].morning_closed, true);
    assert.equal(parsed2026.holidays[1].evening_closed, false);

    const cmp = compareLocalWithOfficialMcxCalendar(
      2026,
      [
        { date: "2026-01-26", morning_closed: true, evening_closed: true, full_day: true },
        { date: "2026-03-03", morning_closed: true, evening_closed: false, full_day: false },
      ],
      parsed2026.holidays
    );
    assert.equal(cmp.matches_official, true);

    const manager = new McxCalendarManager(paths);
    const refresh2026 = await manager.refreshFromOfficialSource({
      year: 2026,
      fetchFn: (async () => new Response(officialHtml, { status: 200 })) as typeof fetch,
    });
    assert.equal(refresh2026.activated, true);
    assert.ok(refresh2026.backup_path && fs.existsSync(refresh2026.backup_path));

    // 2027 must stay NOT_PUBLISHED when official page only has 2026 or returns empty
    const refresh2027 = await manager.refreshFromOfficialSource({
      year: 2027,
      fetchFn: (async () => new Response(officialHtml, { status: 200 })) as typeof fetch,
    });
    assert.equal(refresh2027.activated, false);
    assert.equal(refresh2027.result.verification_status, "NOT_PUBLISHED");

    const status = manager.getStatusReport();
    assert.equal(status.years.y2026.status, "OFFICIAL_VERIFIED");
    assert.equal(status.years.y2027.status, "NOT_PUBLISHED");
    assert.equal(status.years.y2027.holiday_count, 0);
  } finally {
    cleanup();
  }
});

test("Phase 15F: External GIFT NIFTY capability honestly reports Angel One unsupported and normalizes authorized Upstox quotes", async () => {
  const unsupported = checkAngelOneGiftNiftyCapability({
    "NIFTY-SPOT": {
      instrument: "NIFTY-SPOT",
      underlying: "NIFTY",
      symbol: "Nifty 50",
      token: "99926000",
      exchange: "NSE",
      asset_class: "SPOT",
      expiry: null,
      strike: null,
      option_type: null,
      lot_size: 75,
      tick_size: 0.05,
    },
  });
  assert.equal(unsupported.supported, false);

  const missingToken = await fetchUpstoxGiftNiftyQuote({ accessToken: "" });
  assert.equal(missingToken.ok, false);
  assert.equal(missingToken.health.availability, "NOT_CONFIGURED");

  const validUpstox = await fetchUpstoxGiftNiftyQuote({
    accessToken: "upstox_token_demo",
    fetchFn: (async () =>
      new Response(
        JSON.stringify({
          data: {
            "NSE_INDEX:GIFT Nifty": {
              last_price: 24520.5,
              ohlc: { close: 24480.0 },
              timestamp: new Date().toISOString(),
            },
          },
        }),
        { status: 200 }
      )) as typeof fetch,
  });
  assert.equal(validUpstox.ok, true);
  assert.equal(validUpstox.quote?.ltp, 24520.5);
  assert.equal(validUpstox.health.availability, "AVAILABLE");
});

test("Phase 15G: SetupWizardManager 3-section save/test, 16-service state machine matrix, and live server HTTP endpoints", async () => {
  const { tmpDir, cleanup } = makeTempWorkspace("bnf-wiz-");
  const envBackup: Record<string, string | undefined> = {
    ANGEL_API_KEY: process.env.ANGEL_API_KEY,
    ANGEL_CLIENT_CODE: process.env.ANGEL_CLIENT_CODE,
    ANGEL_PIN: process.env.ANGEL_PIN,
    ANGEL_TOTP_SECRET: process.env.ANGEL_TOTP_SECRET,
    BNF_TELEGRAM_BOT_TOKEN: process.env.BNF_TELEGRAM_BOT_TOKEN,
    BNF_TELEGRAM_CHAT_ID: process.env.BNF_TELEGRAM_CHAT_ID,
  };
  try {
    const paths = resolveAppPaths(tmpDir, {});
    ensureAppDirectories(paths);
    const secrets = new SecretsStore({ paths, forceBackend: "AES_256_GCM" });
    const llm = new LlmRouter({ paths, secrets });
    const wizard = new SetupWizardManager({ paths, secrets, llm });

    // Save Angel One credentials & test TOTP generation
    const saveAngel = wizard.saveAngelOneConfig({
      api_key: "angel_key_test",
      client_code: "A12345",
      pin: "1234",
      totp_secret: "JBSWY3DPEHPK3PXP",
    });
    assert.equal(saveAngel.ok, true);
    assert.equal(saveAngel.configured, true);

    const testAngel = await wizard.testAngelOneConnection();
    assert.equal(testAngel.ok, true);
    assert.equal(testAngel.state, "HEALTHY");

    // Verify setup_report.json contains zero raw secrets
    const safeReport = fs.readFileSync(path.join(paths.providersConfig, "setup_report.json"), "utf-8");
    assert.equal(safeReport.includes("angel_key_test"), false);
    assert.equal(safeReport.includes("JBSWY3DPEHPK3PXP"), false);

    // Save Telegram & mock getMe
    const saveTg = wizard.saveTelegramConfig({
      bot_token: "12345678:AABBCCDDEEFFGGHHIIJJKKLLMMNN",
      chat_id: "-10099887766",
    });
    assert.equal(saveTg.ok, true);
    const testTg = await wizard.testTelegramConnection({
      fetchFn: (async () =>
        new Response(JSON.stringify({ ok: true, result: { username: "bnf_research_bot" } }), {
          status: 200,
        })) as typeof fetch,
    });
    assert.equal(testTg.ok, true);

    // Save Ollama without API key & evaluate 16-service state machine
    const saveLlm = wizard.saveLlmConfig({ provider: "OLLAMA", model: "llama3.1" });
    assert.equal(saveLlm.ok, true);
    const matrix = wizard.evaluateServiceHealthMatrix({
      sqliteConnected: true,
      sqliteIntegrityOk: true,
      serverListening: true,
      angelSessionActive: false,
      instrumentMasterCount: 0,
      wsState: "NOT_STARTED",
      historyAvailable: false,
      historyBarCount: 0,
      qualityGateReady: false,
      engineHealthyCount: 37,
      engineTotalCount: 37,
      paperReady: false,
      telegramPaused: false,
      telegramFailedCount: 0,
      supervisorAgentsHealthy: 17,
      supervisorAgentsTotal: 17,
    });
    assert.equal(matrix.services.length, 16);
    assert.equal(matrix.overall_live_status, "LIVE_DATA_UNAVAILABLE");

    // Restore original env vars before spawning child server so test keys never leak into workspace secrets store
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }

    // Live Express endpoint checks on ephemeral port (read-only + validation error verification)
    const port = await getFreePort();
    const dbFile = path.join(tmpDir, "ephemeral_http.sqlite");
    const child = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        BNF_DB_PATH: dbFile,
        BNF_DISABLE_AUTOSTART: "1",
        BNF_DISABLE_RATE_LIMIT: "1",
      },
      stdio: "ignore",
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      let ready = false;
      for (let i = 0; i < 80; i++) {
        try {
          const r = await fetch(`${baseUrl}/health`);
          if (r.ok) {
            ready = true;
            break;
          }
        } catch {
          // wait
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.equal(ready, true);

      const sysServices = (await (await fetch(`${baseUrl}/system/services`)).json()) as {
        services: unknown[];
        overall_live_status: string;
      };
      assert.equal(sysServices.services.length, 16);

      const setupRes = (await (await fetch(`${baseUrl}/setup/status`)).json()) as {
        sections: { angel_one: unknown; telegram: unknown; llm: unknown };
      };
      assert.ok(setupRes.sections.angel_one && setupRes.sections.telegram && setupRes.sections.llm);

      const cfgHealth = (await (await fetch(`${baseUrl}/config/health`)).json()) as {
        starter_thresholds_unvalidated: boolean;
      };
      assert.equal(cfgHealth.starter_thresholds_unvalidated, true);

      const calStatus = (await (await fetch(`${baseUrl}/calendar/mcx/status`)).json()) as {
        years: { y2027: { status: string } };
      };
      assert.equal(calStatus.years.y2027.status, "NOT_PUBLISHED");

      const extProv = (await (await fetch(`${baseUrl}/external-feeds/providers`)).json()) as {
        angel_one_gift_nifty_capability: { supported: boolean };
      };
      assert.equal(extProv.angel_one_gift_nifty_capability.supported, false);

      // Invalid provider save cleanly rejected with 400
      const badLlm = await fetch(`${baseUrl}/setup/llm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: baseUrl },
        body: JSON.stringify({ provider: "OPENAI", api_key: "" }),
      });
      assert.equal(badLlm.status, 400);
    } finally {
      child.kill("SIGTERM");
    }
  } finally {
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    cleanup();
  }
});
