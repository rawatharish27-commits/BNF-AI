import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AlertDeliveryRecord,
  AuditLogRecord,
  BarRevisionEvent,
  CalibrationStoreRecord,
  CommoditySessionMetadataRecord,
  CrossAssetSyncAuditRecord,
  DecisionLedgerRecord,
  DepthSnapshot,
  EngineExecutionLedgerRecord,
  EvidenceLedgerRecord,
  FeedEntitlementRecord,
  InstrumentIdentity,
  InstrumentMasterVersionRecord,
  LifecycleTransitionRecord,
  MarketConditionSeed,
  Nifty500MembershipHistoryRecord,
  OutcomeAttributionRecord,
  PaperLedgerRecord,
  ProvisionalDiscoveryCandidate,
  ProvisionalReviewStatus,
  PsychologyEvidence,
  PsychologyMethodVersionRecord,
  PsychologyReplayResultRecord,
  PsychologyStateTransitionRecord,
  QuarantinedRecord,
  RawRow,
  RegimeTransitionRecord,
  ResearchEvent,
  SavedBacktestRun,
  ScenarioMatchCandidate,
  SectorIndexWeightRecord,
  SignalLedgerRecord,
  SubscriptionCoverageSummary,
  SupervisorAuditEntry,
  SupervisorIncidentRecord,
  SupervisorPermissionLevel,
  SupervisorProposalRecord,
  TelegramRegressionRecord,
  UnderlyingPriceReconciliation,
} from "./types.js";

import { appPaths, ensureAppDirectories } from "./app_paths.js";

const ROOT = appPaths.root;
const DATA_DIR = appPaths.data;
export const DB_PATH = appPaths.database;

export class ResearchDatabase {
  private db: DatabaseSync | null = null;
  private initError: string | null = null;
  private lastError: string | null = null;
  private lastErrorAt: string | null = null;
  private writeErrorCount = 0;
  readonly dbPath: string;

  constructor(customPath?: string) {
    this.dbPath = customPath ? path.resolve(customPath) : DB_PATH;
    this.connect();
  }

  private recordDbError(op: string, err: unknown): void {
    const raw = err instanceof Error ? err.message : String(err);
    const safeMsg = raw.replace(/(token|key|secret|pin|password)=([^\s&]+)/gi, "$1=[REDACTED]");
    this.writeErrorCount += 1;
    this.lastError = `${op}:${safeMsg}`;
    this.lastErrorAt = new Date().toISOString();
  }

  getLastError(): string | null {
    return this.lastError || this.initError;
  }

  getErrorStats(): { write_error_count: number; last_error: string | null; last_error_at: string | null } {
    return {
      write_error_count: this.writeErrorCount,
      last_error: this.lastError || this.initError,
      last_error_at: this.lastErrorAt,
    };
  }

  private connect(): void {
    try {
      ensureAppDirectories();
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      const db = new DatabaseSync(this.dbPath);
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS raw_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          asset_class TEXT NOT NULL,
          instrument TEXT NOT NULL,
          timestamp TEXT NOT NULL,
          receive_time TEXT,
          open REAL,
          high REAL,
          low REAL,
          close REAL NOT NULL,
          volume REAL,
          oi REAL,
          bid REAL,
          ask REAL,
          bid_size REAL,
          ask_size REAL,
          trade_price REAL,
          trade_size REAL,
          source TEXT,
          evidence TEXT,
          UNIQUE(asset_class, instrument, timestamp)
        );
        CREATE INDEX IF NOT EXISTS idx_raw_events_ts ON raw_events(timestamp DESC);

        CREATE TABLE IF NOT EXISTS history_candles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          instrument TEXT NOT NULL,
          interval TEXT NOT NULL DEFAULT 'FIVE_MINUTE',
          timestamp TEXT NOT NULL,
          open REAL NOT NULL,
          high REAL NOT NULL,
          low REAL NOT NULL,
          close REAL NOT NULL,
          volume REAL,
          oi REAL,
          bid REAL,
          ask REAL,
          receive_time TEXT,
          asset_class TEXT,
          underlying TEXT,
          finality TEXT,
          source TEXT,
          fetched_at TEXT,
          UNIQUE(instrument, interval, timestamp)
        );
        CREATE INDEX IF NOT EXISTS idx_history_ts ON history_candles(instrument, interval, timestamp ASC);

        CREATE TABLE IF NOT EXISTS research_events (
          event_id TEXT PRIMARY KEY,
          event_type TEXT NOT NULL,
          section TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS depth_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          instrument TEXT NOT NULL,
          asset_class TEXT,
          timestamp TEXT NOT NULL,
          receive_time TEXT,
          bids_json TEXT NOT NULL,
          asks_json TEXT NOT NULL,
          UNIQUE(instrument, timestamp)
        );

        CREATE TABLE IF NOT EXISTS active_signals (
          signal_id TEXT PRIMARY KEY,
          underlying TEXT NOT NULL DEFAULT 'BANKNIFTY',
          asset_class TEXT NOT NULL DEFAULT 'FUTURES',
          instrument TEXT NOT NULL,
          expiry TEXT,
          direction TEXT NOT NULL,
          timeframe TEXT NOT NULL DEFAULT '5m',
          signal_time TEXT NOT NULL,
          entry REAL NOT NULL,
          stop_loss REAL NOT NULL,
          targets_json TEXT NOT NULL,
          risk_points REAL,
          reward_ratio REAL,
          zone TEXT,
          depth_status TEXT,
          state TEXT NOT NULL,
          outcome TEXT NOT NULL DEFAULT 'PENDING',
          exit_price REAL,
          exit_time TEXT,
          pnl_points REAL,
          telegram_status TEXT,
          rationale TEXT
        );

        CREATE TABLE IF NOT EXISTS config_versions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version TEXT NOT NULL,
          config_hash TEXT NOT NULL,
          recorded_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS kv_state (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS lifecycle_transitions (
          transition_id TEXT PRIMARY KEY,
          object_type TEXT NOT NULL,
          object_id TEXT NOT NULL,
          previous_state TEXT,
          next_state TEXT NOT NULL,
          reason TEXT NOT NULL,
          event_time TEXT NOT NULL,
          receive_time TEXT NOT NULL,
          detection_time TEXT,
          recording_time TEXT NOT NULL,
          confirmation_time TEXT,
          evidence_ids_json TEXT NOT NULL,
          code_version TEXT NOT NULL,
          config_version TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_lc_obj ON lifecycle_transitions(object_type, object_id, event_time);

        CREATE TABLE IF NOT EXISTS scenario_cases (
          case_id TEXT PRIMARY KEY,
          scenario_id TEXT NOT NULL,
          semantic_version TEXT NOT NULL,
          family TEXT NOT NULL,
          direction TEXT NOT NULL,
          lifecycle_state TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          detected_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_scen_id ON scenario_cases(scenario_id, detected_at DESC);

        CREATE TABLE IF NOT EXISTS outcome_attributions (
          attribution_id TEXT PRIMARY KEY,
          case_id TEXT NOT NULL,
          scenario_id TEXT NOT NULL,
          signal_time TEXT NOT NULL,
          outcome_window_bars INTEGER NOT NULL,
          resolved_at TEXT NOT NULL,
          max_favorable_excursion REAL NOT NULL,
          max_adverse_excursion REAL NOT NULL,
          forward_return_pts REAL NOT NULL,
          outcome_label TEXT NOT NULL,
          evidence_class TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS quarantined_records (
          quarantine_id TEXT PRIMARY KEY,
          quarantined_at TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          instrument TEXT NOT NULL,
          timestamp TEXT,
          reason TEXT NOT NULL,
          raw_ref TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS alert_ledger (
          alert_id TEXT PRIMARY KEY,
          signal_id TEXT NOT NULL,
          channel TEXT NOT NULL,
          alert_category TEXT,
          state TEXT NOT NULL,
          created_at TEXT NOT NULL,
          detail TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_alert_ledger_sig ON alert_ledger(signal_id, state);

        CREATE TABLE IF NOT EXISTS alert_dedupe (
          signal_id TEXT PRIMARY KEY,
          channel TEXT NOT NULL,
          state TEXT NOT NULL,
          alert_id TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS regime_transitions (
          transition_id TEXT PRIMARY KEY,
          dimension TEXT NOT NULL,
          from_regime TEXT,
          to_regime TEXT NOT NULL,
          timestamp TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          evidence_class TEXT NOT NULL,
          reason TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_regime_ts ON regime_transitions(timestamp DESC);

        CREATE TABLE IF NOT EXISTS bar_revisions (
          revision_id TEXT PRIMARY KEY,
          instrument TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          bar_time TEXT NOT NULL,
          previous_close REAL NOT NULL,
          revised_close REAL NOT NULL,
          received_at TEXT NOT NULL,
          reason TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS provisional_discoveries (
          candidate_id TEXT PRIMARY KEY,
          version TEXT NOT NULL,
          pattern_fingerprint TEXT NOT NULL,
          event_sequence_json TEXT NOT NULL,
          event_refs_json TEXT NOT NULL,
          sample_count INTEGER NOT NULL,
          baseline_frequency REAL,
          false_discovery_review TEXT,
          review_status TEXT NOT NULL,
          limitations_json TEXT NOT NULL,
          first_seen TEXT NOT NULL,
          last_seen TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          audit_id TEXT PRIMARY KEY,
          timestamp TEXT NOT NULL,
          engine_id TEXT NOT NULL,
          action TEXT NOT NULL,
          code_version TEXT NOT NULL,
          config_version TEXT NOT NULL,
          detail TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(timestamp DESC);

        CREATE TABLE IF NOT EXISTS backtest_runs (
          run_id TEXT PRIMARY KEY,
          created_at TEXT NOT NULL,
          underlying TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          instrument TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          variant TEXT NOT NULL,
          sample_size INTEGER NOT NULL,
          expectancy_pts REAL NOT NULL,
          win_rate_pct REAL,
          max_drawdown_pts REAL NOT NULL,
          calibration_status TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bt_runs_created ON backtest_runs(created_at DESC);

        CREATE TABLE IF NOT EXISTS market_condition_library (
          condition_id TEXT PRIMARY KEY,
          family TEXT NOT NULL,
          scenario_id TEXT NOT NULL,
          title TEXT NOT NULL,
          regime TEXT NOT NULL,
          direction TEXT NOT NULL,
          source TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          summary TEXT NOT NULL,
          expected_outcome TEXT NOT NULL,
          tags_json TEXT NOT NULL,
          bars_json TEXT NOT NULL,
          evaluation_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mcond_family ON market_condition_library(family, scenario_id);

        CREATE TABLE IF NOT EXISTS schema_migrations (
          migration_id TEXT PRIMARY KEY,
          description TEXT NOT NULL,
          applied_at TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'APPLIED',
          rollback_sql TEXT
        );

        CREATE TABLE IF NOT EXISTS instrument_universe_master (
          instrument_key TEXT PRIMARY KEY,
          index_id TEXT NOT NULL,
          nse_symbol TEXT NOT NULL,
          exchange_token TEXT,
          company_name TEXT NOT NULL,
          isin TEXT,
          sector TEXT NOT NULL,
          industry TEXT NOT NULL,
          index_weight REAL,
          weight_source TEXT NOT NULL,
          membership_effective_date TEXT NOT NULL,
          addition_date TEXT,
          removal_date TEXT,
          instrument_status TEXT NOT NULL,
          source TEXT NOT NULL,
          source_timestamp TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_univ_sym ON instrument_universe_master(nse_symbol, instrument_status);

        CREATE TABLE IF NOT EXISTS nifty500_membership_history (
          event_id TEXT PRIMARY KEY,
          index_id TEXT NOT NULL,
          nse_symbol TEXT NOT NULL,
          action TEXT NOT NULL,
          effective_date TEXT NOT NULL,
          source TEXT NOT NULL,
          recorded_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sector_index_weights (
          sector TEXT PRIMARY KEY,
          index_id TEXT NOT NULL,
          member_count INTEGER NOT NULL,
          total_weight REAL,
          weight_source TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mcx_contract_master (
          instrument TEXT PRIMARY KEY,
          exchange TEXT NOT NULL DEFAULT 'MCX',
          symbol TEXT NOT NULL,
          base_commodity TEXT NOT NULL,
          token TEXT,
          commodity_category TEXT NOT NULL,
          expiry TEXT,
          contract_multiplier REAL NOT NULL,
          lot_size REAL NOT NULL,
          tick_size REAL NOT NULL,
          price_unit TEXT NOT NULL,
          trading_session TEXT NOT NULL,
          settlement_meta TEXT,
          source TEXT NOT NULL,
          effective_date TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS commodity_session_metadata (
          commodity TEXT PRIMARY KEY,
          trading_session TEXT NOT NULL,
          morning_open TEXT NOT NULL,
          evening_close TEXT NOT NULL,
          timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS raw_tick_audit (
          tick_id TEXT PRIMARY KEY,
          instrument TEXT NOT NULL,
          exchange TEXT NOT NULL,
          token TEXT NOT NULL,
          event_time TEXT,
          receive_time TEXT NOT NULL,
          exchange_sequence TEXT,
          local_sequence INTEGER NOT NULL,
          method TEXT NOT NULL,
          quality TEXT NOT NULL,
          price REAL NOT NULL,
          volume REAL,
          oi REAL
        );
        CREATE INDEX IF NOT EXISTS idx_raw_tick_inst ON raw_tick_audit(instrument, receive_time DESC);

        CREATE TABLE IF NOT EXISTS tick_quality_ledger (
          rejection_id TEXT PRIMARY KEY,
          timestamp TEXT NOT NULL,
          exchange TEXT NOT NULL,
          symbol_token TEXT NOT NULL,
          instrument TEXT,
          reason TEXT NOT NULL,
          classification TEXT NOT NULL,
          exchange_timestamp_raw TEXT,
          local_sequence INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tick_rej_ts ON tick_quality_ledger(timestamp DESC);

        CREATE TABLE IF NOT EXISTS subscription_coverage (
          snapshot_id TEXT PRIMARY KEY,
          recorded_at TEXT NOT NULL,
          total_requested INTEGER NOT NULL,
          subscribed_count INTEGER NOT NULL,
          queued_count INTEGER NOT NULL,
          missing_count INTEGER NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cross_asset_sync_audit (
          sync_id TEXT PRIMARY KEY,
          underlying TEXT NOT NULL,
          evaluated_at TEXT NOT NULL,
          spot_ltp REAL,
          futures_ltp REAL,
          skew_seconds REAL,
          basis REAL,
          basis_status TEXT NOT NULL,
          source_quality TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS feed_entitlement_status (
          feed_name TEXT PRIMARY KEY,
          status TEXT NOT NULL,
          source TEXT NOT NULL,
          entitlement_note TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS engine_execution_ledger (
          ledger_id TEXT PRIMARY KEY,
          recorded_at TEXT NOT NULL,
          engine_id TEXT NOT NULL,
          asset_universe TEXT NOT NULL,
          execution_state TEXT NOT NULL,
          execution_count INTEGER NOT NULL,
          failure_count INTEGER NOT NULL,
          error_or_blocker TEXT
        );

        CREATE TABLE IF NOT EXISTS telegram_regression_ledger (
          case_id TEXT PRIMARY KEY,
          recorded_at TEXT NOT NULL,
          instrument TEXT NOT NULL,
          expected_status TEXT NOT NULL,
          actual_status TEXT NOT NULL,
          passed INTEGER NOT NULL,
          detail TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS psychology_observations (
          evidence_id TEXT PRIMARY KEY,
          engine_id TEXT NOT NULL,
          instrument_id TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          event_time TEXT NOT NULL,
          observation_time TEXT NOT NULL,
          category TEXT NOT NULL,
          label TEXT NOT NULL,
          direction TEXT NOT NULL,
          provenance TEXT NOT NULL,
          quality TEXT NOT NULL,
          state TEXT NOT NULL,
          is_provisional INTEGER NOT NULL DEFAULT 0,
          replay_mode TEXT NOT NULL DEFAULT 'UNKNOWN',
          independence_group TEXT NOT NULL,
          invalidation_condition TEXT,
          expiry_condition TEXT,
          methodology_version TEXT NOT NULL,
          summary TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_psy_obs_inst ON psychology_observations(instrument_id, timeframe, event_time DESC);

        CREATE TABLE IF NOT EXISTS psychology_evidence_links (
          link_id TEXT PRIMARY KEY,
          evidence_id TEXT NOT NULL,
          related_evidence_id TEXT NOT NULL,
          relation_type TEXT NOT NULL,
          recorded_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_psy_links_ev ON psychology_evidence_links(evidence_id);

        CREATE TABLE IF NOT EXISTS psychology_state_history (
          transition_id TEXT PRIMARY KEY,
          evidence_id TEXT NOT NULL,
          engine_id TEXT NOT NULL,
          instrument_id TEXT NOT NULL,
          previous_state TEXT,
          next_state TEXT NOT NULL,
          reason TEXT NOT NULL,
          event_time TEXT NOT NULL,
          recorded_at TEXT NOT NULL,
          methodology_version TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_psy_state_ev ON psychology_state_history(evidence_id, recorded_at DESC);

        CREATE TABLE IF NOT EXISTS psychology_calibration (
          calibration_id TEXT PRIMARY KEY,
          engine_id TEXT NOT NULL,
          label TEXT NOT NULL,
          regime TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          sample_size INTEGER NOT NULL,
          precision_val REAL,
          recall_val REAL,
          invalidation_rate REAL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS psychology_replay_results (
          replay_id TEXT PRIMARY KEY,
          instrument_id TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          evaluated_at TEXT NOT NULL,
          bars_evaluated INTEGER NOT NULL,
          baseline_expectancy REAL,
          psychology_expectancy REAL,
          false_positive_reduction INTEGER NOT NULL,
          verdict TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS psychology_method_versions (
          version_key TEXT PRIMARY KEY,
          engine_id TEXT NOT NULL,
          methodology_version TEXT NOT NULL,
          description TEXT NOT NULL,
          recorded_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS instrument_master_versions (
          master_version TEXT PRIMARY KEY,
          source_provenance TEXT NOT NULL,
          source_ref TEXT,
          contract_count INTEGER NOT NULL,
          duplicate_count INTEGER NOT NULL,
          rejected_count INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          checksum TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_inst_master_created ON instrument_master_versions(created_at DESC);

        CREATE TABLE IF NOT EXISTS instrument_identity_snapshots (
          snapshot_id TEXT PRIMARY KEY,
          master_version TEXT NOT NULL,
          map_key TEXT NOT NULL,
          exchange TEXT NOT NULL,
          segment TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          underlying TEXT NOT NULL,
          canonical_instrument TEXT NOT NULL,
          symbol TEXT NOT NULL,
          trading_symbol TEXT NOT NULL,
          token TEXT NOT NULL,
          instrument_type TEXT NOT NULL,
          expiry TEXT,
          strike REAL,
          option_type TEXT,
          tick_size REAL,
          lot_size REAL,
          source_provenance TEXT NOT NULL,
          captured_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_inst_snap_ver ON instrument_identity_snapshots(master_version);
        CREATE INDEX IF NOT EXISTS idx_inst_snap_tok ON instrument_identity_snapshots(exchange, token, captured_at DESC);
        CREATE INDEX IF NOT EXISTS idx_inst_snap_sym ON instrument_identity_snapshots(canonical_instrument, captured_at DESC);

        CREATE TABLE IF NOT EXISTS decision_ledger (
          decision_id TEXT PRIMARY KEY,
          underlying TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          verdict TEXT NOT NULL,
          bias TEXT,
          regime TEXT,
          confidence REAL,
          generated_at TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          UNIQUE(underlying, timeframe, generated_at)
        );
        CREATE INDEX IF NOT EXISTS idx_decision_ledger_ts ON decision_ledger(underlying, timeframe, generated_at DESC);

        CREATE TABLE IF NOT EXISTS evidence_ledger (
          evidence_id TEXT PRIMARY KEY,
          signal_id TEXT,
          module_id TEXT NOT NULL,
          group_id TEXT NOT NULL,
          direction TEXT NOT NULL,
          status TEXT NOT NULL,
          weight REAL,
          evaluated_at TEXT NOT NULL,
          detail TEXT,
          payload_json TEXT,
          UNIQUE(evidence_id)
        );
        CREATE INDEX IF NOT EXISTS idx_evidence_ledger_eval ON evidence_ledger(module_id, evaluated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_evidence_ledger_sig ON evidence_ledger(signal_id);

        CREATE TABLE IF NOT EXISTS signal_ledger (
          signal_id TEXT PRIMARY KEY,
          underlying TEXT NOT NULL,
          instrument TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          direction TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          signal_time TEXT NOT NULL,
          methodology_version TEXT NOT NULL DEFAULT 'v2.7.4',
          state TEXT NOT NULL DEFAULT 'NEW',
          target_prices_json TEXT,
          stop_loss REAL,
          risk_points REAL,
          quantity INTEGER,
          payload_json TEXT,
          UNIQUE(signal_id)
        );
        CREATE INDEX IF NOT EXISTS idx_signal_ledger_time ON signal_ledger(underlying, timeframe, signal_time DESC);

        CREATE TABLE IF NOT EXISTS paper_ledger (
          trade_id TEXT PRIMARY KEY,
          signal_id TEXT NOT NULL,
          instrument TEXT NOT NULL,
          asset_class TEXT NOT NULL,
          direction TEXT NOT NULL,
          entry_time TEXT NOT NULL,
          entry_price REAL NOT NULL,
          exit_time TEXT,
          exit_price REAL,
          pnl_points REAL,
          pnl_amount REAL,
          outcome TEXT NOT NULL DEFAULT 'PENDING',
          lifecycle_state TEXT NOT NULL DEFAULT 'ACTIVE',
          metadata_json TEXT,
          UNIQUE(trade_id)
        );
        CREATE INDEX IF NOT EXISTS idx_paper_ledger_entry ON paper_ledger(instrument, entry_time DESC);
        CREATE INDEX IF NOT EXISTS idx_paper_ledger_sig ON paper_ledger(signal_id);

        CREATE TABLE IF NOT EXISTS calibration_store (
          calibration_id TEXT PRIMARY KEY,
          method_name TEXT NOT NULL,
          sample_size INTEGER NOT NULL,
          win_rate REAL,
          expectancy REAL,
          sharpe_ratio REAL,
          calibrated_at TEXT NOT NULL,
          parameters_json TEXT NOT NULL,
          UNIQUE(calibration_id)
        );
        CREATE INDEX IF NOT EXISTS idx_calibration_store_cal ON calibration_store(method_name, calibrated_at DESC);

        CREATE TABLE IF NOT EXISTS supervisor_incidents (
          incident_id TEXT PRIMARY KEY,
          agent_name TEXT NOT NULL,
          severity TEXT NOT NULL,
          category TEXT NOT NULL,
          title TEXT NOT NULL,
          root_cause TEXT NOT NULL,
          evidence_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'OPEN',
          detected_at TEXT NOT NULL,
          resolved_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sup_inc_status ON supervisor_incidents(status, detected_at DESC);

        CREATE TABLE IF NOT EXISTS supervisor_proposals (
          proposal_id TEXT PRIMARY KEY,
          incident_id TEXT,
          agent_name TEXT NOT NULL,
          permission_level TEXT NOT NULL,
          proposal_type TEXT NOT NULL,
          title TEXT NOT NULL,
          rationale TEXT NOT NULL,
          target_files_json TEXT NOT NULL,
          diff_preview TEXT NOT NULL,
          sandbox_test_status TEXT NOT NULL DEFAULT 'NOT_RUN',
          sandbox_test_output TEXT,
          approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
          created_at TEXT NOT NULL,
          decided_at TEXT,
          decided_by TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sup_prop_status ON supervisor_proposals(approval_status, created_at DESC);

        CREATE TABLE IF NOT EXISTS supervisor_audit_history (
          audit_id TEXT PRIMARY KEY,
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          permission_level TEXT NOT NULL,
          target_id TEXT,
          detail TEXT NOT NULL,
          recorded_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sup_audit_ts ON supervisor_audit_history(recorded_at DESC);
      `);
      this.migrateTables(db);
      try {
        fs.chmodSync(this.dbPath, 0o600);
      } catch {
        // ignore chmod failures on restricted filesystems
      }
      this.db = db;
      this.initError = null;
    } catch (err) {
      this.db = null;
      this.initError = err instanceof Error ? err.message : String(err);
      this.lastError = this.initError;
    }
  }

  private migrateTables(db: DatabaseSync): void {
    const safeAlter = (sql: string) => {
      try {
        db.exec(sql);
      } catch {
        // column already exists
      }
    };
    safeAlter("ALTER TABLE history_candles ADD COLUMN interval TEXT NOT NULL DEFAULT 'FIVE_MINUTE'");
    safeAlter("ALTER TABLE history_candles ADD COLUMN oi REAL");
    safeAlter("ALTER TABLE history_candles ADD COLUMN bid REAL");
    safeAlter("ALTER TABLE history_candles ADD COLUMN ask REAL");
    safeAlter("ALTER TABLE history_candles ADD COLUMN receive_time TEXT");
    safeAlter("ALTER TABLE history_candles ADD COLUMN asset_class TEXT");
    safeAlter("ALTER TABLE history_candles ADD COLUMN underlying TEXT");
    safeAlter("ALTER TABLE history_candles ADD COLUMN finality TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN underlying TEXT NOT NULL DEFAULT 'BANKNIFTY'");
    safeAlter("ALTER TABLE active_signals ADD COLUMN asset_class TEXT NOT NULL DEFAULT 'FUTURES'");
    safeAlter("ALTER TABLE active_signals ADD COLUMN expiry TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN timeframe TEXT NOT NULL DEFAULT '5m'");
    safeAlter("ALTER TABLE active_signals ADD COLUMN risk_points REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN reward_ratio REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN outcome TEXT NOT NULL DEFAULT 'PENDING'");
    safeAlter("ALTER TABLE active_signals ADD COLUMN exit_price REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN exit_time TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN pnl_points REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN telegram_status TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN rationale TEXT");
    // §6 RawRow common + options/futures metadata columns
    safeAlter("ALTER TABLE raw_events ADD COLUMN event_id TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN raw_ref TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN sequence TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN timezone TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN method TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN quality TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN schema_version TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN underlying TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN expiry TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN strike REAL");
    safeAlter("ALTER TABLE raw_events ADD COLUMN option_type TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN iv REAL");
    safeAlter("ALTER TABLE outcome_attributions ADD COLUMN regime_tag TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN initial_stop_loss REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN stop_transitions_json TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN gross_pnl_points REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN estimated_cost_points REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN net_pnl_points REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN unrealized_pnl_points REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN exit_classification TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN eligibility_status TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN eligibility_reasons_json TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN research_reference_price REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN simulated_fill_price REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN expected_stop_price REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN slippage_points REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN exit_reason TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN exit_quote_time TEXT");
    safeAlter("ALTER TABLE active_signals ADD COLUMN exit_quote_price REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN lot_size REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN quantity REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN gross_pnl_inr REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN estimated_cost_inr REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN net_pnl_inr REAL");
    safeAlter("ALTER TABLE active_signals ADD COLUMN processed_lifecycle_events_json TEXT");
    safeAlter("ALTER TABLE alert_ledger ADD COLUMN alert_category TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN exchange TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN detection_time TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN recording_time TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN confirmation_time TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN local_sequence INTEGER");
    safeAlter("ALTER TABLE engine_execution_ledger ADD COLUMN payload_json TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN source_mode TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN connection_generation TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN process_time TEXT");
    safeAlter("ALTER TABLE raw_events ADD COLUMN persist_time TEXT");

    try {
      const migrations: Array<[string, string, string]> = [
        ["2026-12-17-001-universe-mcx", "Add NIFTY 500 universe, MCX contract master, and tick audit tables", "DROP TABLE IF EXISTS telegram_regression_ledger;"],
        ["2026-12-17-002-raw-timestamps", "Add 5-timestamp Blueprint provenance columns on raw_events", ""],
        ["2026-12-17-003-engine-ledger-provenance", "Add payload_json invocation provenance column to engine_execution_ledger", ""],
        ["2026-12-17-004-purge-unexecuted-engine-ledger", "Remove legacy unexecuted zero-count startup rows from engine_execution_ledger", ""],
        ["2026-12-18-005-psychology-intelligence-tables", "Add psychology_observations, links, state history, calibration, replay results, and method versions tables", ""],
        ["2026-12-18-006-instrument-master-versions", "Add immutable instrument_master_versions and instrument_identity_snapshots tables", ""],
        ["2026-12-18-007-supervisor-and-phase-ledgers", "Add Phase 25 supervisor incidents, proposals, audit history tables and Phase 5 storage ledger wiring", "DROP TABLE IF EXISTS supervisor_incidents; DROP TABLE IF EXISTS supervisor_proposals; DROP TABLE IF EXISTS supervisor_audit_history;"],
      ];
      db.exec("BEGIN");
      try {
        const stmt = db.prepare(
          `INSERT OR IGNORE INTO schema_migrations (migration_id, description, applied_at, status, rollback_sql)
           VALUES (?, ?, ?, 'APPLIED', ?)`
        );
        const nowIso = new Date().toISOString();
        for (const [id, desc, rb] of migrations) {
          stmt.run(id, desc, nowIso, rb);
        }
        db.exec("DELETE FROM engine_execution_ledger WHERE execution_count <= 0 AND failure_count <= 0");
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.lastError = `MIGRATION_ERROR:${err instanceof Error ? err.message : String(err)}`;
    }
  }

  ping(): {
    connected: boolean;
    engine: string;
    path: string;
    error?: string;
    last_error?: string | null;
    last_error_at?: string | null;
    write_error_count?: number;
    counts?: Record<string, number>;
  } {
    if (!this.db) {
      this.connect();
    }
    if (!this.db) {
      return {
        connected: false,
        engine: "sqlite",
        path: this.dbPath,
        error: this.initError || "Database unavailable",
        last_error: this.lastError,
        last_error_at: this.lastErrorAt,
        write_error_count: this.writeErrorCount,
      };
    }
    try {
      this.db.prepare("SELECT 1 AS ok").get();
      const countOf = (table: string): number => {
        const row = this.db!.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as
          | { cnt: number }
          | undefined;
        return Number(row?.cnt || 0);
      };
      return {
        connected: true,
        engine: "sqlite",
        path: this.dbPath,
        last_error: this.lastError,
        last_error_at: this.lastErrorAt,
        write_error_count: this.writeErrorCount,
        counts: {
          raw_events: countOf("raw_events"),
          history_candles: countOf("history_candles"),
          research_events: countOf("research_events"),
          depth_events: countOf("depth_events"),
          active_signals: countOf("active_signals"),
          lifecycle_transitions: countOf("lifecycle_transitions"),
          scenario_cases: countOf("scenario_cases"),
          outcome_attributions: countOf("outcome_attributions"),
          regime_transitions: countOf("regime_transitions"),
          bar_revisions: countOf("bar_revisions"),
          provisional_discoveries: countOf("provisional_discoveries"),
          audit_logs: countOf("audit_logs"),
          backtest_runs: countOf("backtest_runs"),
          market_condition_library: countOf("market_condition_library"),
          instrument_universe_master: countOf("instrument_universe_master"),
          nifty500_membership_history: countOf("nifty500_membership_history"),
          sector_index_weights: countOf("sector_index_weights"),
          mcx_contract_master: countOf("mcx_contract_master"),
          commodity_session_metadata: countOf("commodity_session_metadata"),
          raw_tick_audit: countOf("raw_tick_audit"),
          tick_quality_ledger: countOf("tick_quality_ledger"),
          subscription_coverage: countOf("subscription_coverage"),
          cross_asset_sync_audit: countOf("cross_asset_sync_audit"),
          feed_entitlement_status: countOf("feed_entitlement_status"),
          engine_execution_ledger: countOf("engine_execution_ledger"),
          telegram_regression_ledger: countOf("telegram_regression_ledger"),
          psychology_observations: countOf("psychology_observations"),
          psychology_evidence_links: countOf("psychology_evidence_links"),
          psychology_state_history: countOf("psychology_state_history"),
          psychology_calibration: countOf("psychology_calibration"),
          psychology_replay_results: countOf("psychology_replay_results"),
          psychology_method_versions: countOf("psychology_method_versions"),
          decision_ledger: countOf("decision_ledger"),
          evidence_ledger: countOf("evidence_ledger"),
          signal_ledger: countOf("signal_ledger"),
          paper_ledger: countOf("paper_ledger"),
          calibration_store: countOf("calibration_store"),
          supervisor_incidents: countOf("supervisor_incidents"),
          supervisor_proposals: countOf("supervisor_proposals"),
          supervisor_audit_history: countOf("supervisor_audit_history"),
          schema_migrations: countOf("schema_migrations"),
        },
      };
    } catch (err) {
      const pingErr = err instanceof Error ? err.message : String(err);
      return {
        connected: false,
        engine: "sqlite",
        path: this.dbPath,
        error: pingErr,
        last_error: this.lastError ?? pingErr,
        last_error_at: this.lastErrorAt,
        write_error_count: this.writeErrorCount,
      };
    }
  }

  setKv(key: string, value: unknown): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT INTO kv_state (key, value_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
        .run(key, JSON.stringify(value), new Date().toISOString());
    } catch (err) {
      this.recordDbError("setKv", err);
    }
  }

  getKv<T>(key: string): T | null {
    if (!this.db) return null;
    try {
      const row = this.db
        .prepare("SELECT value_json FROM kv_state WHERE key = ?")
        .get(key) as { value_json: string } | undefined;
      if (!row?.value_json) return null;
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  deleteKv(key: string): void {
    if (!this.db) return;
    try {
      this.db.prepare("DELETE FROM kv_state WHERE key = ?").run(key);
    } catch (err) {
      this.recordDbError("deleteKv", err);
    }
  }

  insertRawEvents(rows: RawRow[]): { attempted: number; persisted: number; failed: number; persist_time: string | null; error?: string } {
    if (!rows.length) {
      return { attempted: 0, persisted: 0, failed: 0, persist_time: null };
    }
    if (!this.db) {
      this.recordDbError("insertRawEvents", "DB_UNAVAILABLE");
      return {
        attempted: rows.length,
        persisted: 0,
        failed: rows.length,
        persist_time: null,
        error: "DB_UNAVAILABLE",
      };
    }
    try {
      const persistTime = new Date().toISOString();
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO raw_events (
          asset_class, instrument, timestamp, receive_time,
          open, high, low, close, volume, oi, bid, ask,
          bid_size, ask_size, trade_price, trade_size, source, evidence,
          event_id, raw_ref, sequence, timezone, method, quality, schema_version,
          underlying, expiry, strike, option_type, iv,
          source_mode, connection_generation, process_time, persist_time
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      let persistedCount = 0;
      this.db.exec("BEGIN");
      try {
        for (const r of rows) {
          const eventId =
            r.event_id ||
            crypto
              .createHash("sha1")
              .update(`${r.asset_class}|${r.instrument}|${r.timestamp}|${r.sequence ?? ""}`)
              .digest("hex")
              .slice(0, 20);
          const info = stmt.run(
            r.asset_class,
            r.instrument,
            r.timestamp,
            r.receive_time ?? null,
            r.open ?? null,
            r.high ?? null,
            r.low ?? null,
            r.close,
            r.volume ?? null,
            r.oi ?? null,
            r.bid ?? null,
            r.ask ?? null,
            r.bid_size ?? null,
            r.ask_size ?? null,
            r.trade_price ?? null,
            r.trade_size ?? null,
            r.source ?? null,
            r.evidence ?? null,
            eventId,
            r.raw_ref ?? `${r.source || "STREAM"}:${r.instrument}:${r.timestamp}`,
            r.sequence != null ? String(r.sequence) : null,
            r.timezone ?? "Asia/Kolkata",
            r.method ?? (r.asset_class === "SPOT" ? "INDEX_LTP" : "BROKER_STREAM"),
            r.quality ?? "HEALTHY",
            r.schema_version ?? "1.0.0",
            r.underlying ?? null,
            r.expiry ?? null,
            r.strike ?? null,
            r.option_type ?? null,
            r.iv ?? null,
            r.source_mode ?? null,
            r.connection_generation ?? null,
            r.process_time ?? null,
            persistTime
          );
          persistedCount += Number(info.changes ?? 0);
        }
        this.db.exec(
          "DELETE FROM raw_events WHERE id NOT IN (SELECT id FROM raw_events ORDER BY id DESC LIMIT 25000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return {
        attempted: rows.length,
        persisted: persistedCount,
        failed: 0,
        persist_time: persistTime,
      };
    } catch (err) {
      this.recordDbError("insertRawEvents", err);
      return {
        attempted: rows.length,
        persisted: 0,
        failed: rows.length,
        persist_time: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  loadRecentRawEvents(limit = 5000): RawRow[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare(
          `SELECT asset_class, instrument, timestamp, receive_time, open, high, low, close,
                  volume, oi, bid, ask, bid_size, ask_size, trade_price, trade_size, source, evidence,
                  event_id, raw_ref, sequence, timezone, method, quality, schema_version,
                  underlying, expiry, strike, option_type, iv
           FROM raw_events ORDER BY id DESC LIMIT ?`
        )
        .all(limit) as Array<Record<string, unknown>>;
      return rows.reverse().map((r, i) => ({
        row_number: i + 1,
        asset_class: String(r.asset_class),
        instrument: String(r.instrument),
        timestamp: String(r.timestamp),
        receive_time: r.receive_time ? String(r.receive_time) : undefined,
        open: r.open != null ? Number(r.open) : null,
        high: r.high != null ? Number(r.high) : null,
        low: r.low != null ? Number(r.low) : null,
        close: Number(r.close),
        volume: r.volume != null ? Number(r.volume) : null,
        oi: r.oi != null ? Number(r.oi) : null,
        bid: r.bid != null ? Number(r.bid) : null,
        ask: r.ask != null ? Number(r.ask) : null,
        bid_size: r.bid_size != null ? Number(r.bid_size) : null,
        ask_size: r.ask_size != null ? Number(r.ask_size) : null,
        trade_price: r.trade_price != null ? Number(r.trade_price) : null,
        trade_size: r.trade_size != null ? Number(r.trade_size) : null,
        source: r.source ? String(r.source) : undefined,
        evidence: r.evidence ? String(r.evidence) : undefined,
        event_id: r.event_id ? String(r.event_id) : undefined,
        raw_ref: r.raw_ref ? String(r.raw_ref) : undefined,
        sequence: r.sequence ? String(r.sequence) : null,
        timezone: r.timezone ? String(r.timezone) : undefined,
        method: r.method ? String(r.method) : undefined,
        quality: r.quality ? String(r.quality) : undefined,
        schema_version: r.schema_version ? String(r.schema_version) : undefined,
        underlying: r.underlying ? String(r.underlying) : undefined,
        expiry: r.expiry ? String(r.expiry) : null,
        strike: r.strike != null ? Number(r.strike) : null,
        option_type: r.option_type ? String(r.option_type) : null,
        iv: r.iv != null ? Number(r.iv) : null,
      }));
    } catch {
      return [];
    }
  }

  saveHistoryCandles(
    instrument: string,
    interval: string,
    source: string,
    fetchedAt: string,
    candles: RawRow[]
  ): { attempted: number; persisted: number; failed: number; error?: string } {
    if (!candles.length) {
      return { attempted: 0, persisted: 0, failed: 0 };
    }
    if (!this.db) {
      this.recordDbError("saveHistoryCandles", "DB_UNAVAILABLE");
      return { attempted: candles.length, persisted: 0, failed: candles.length, error: "DB_UNAVAILABLE" };
    }
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO history_candles (
          instrument, interval, timestamp, open, high, low, close, volume, oi, bid, ask, receive_time, asset_class, underlying, finality, source, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      let persistedCount = 0;
      this.db.exec("BEGIN");
      try {
        for (const c of candles) {
          const parsedMs = Date.parse(c.timestamp);
          const normTs = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : c.timestamp;
          const ac = c.asset_class ? String(c.asset_class).toUpperCase() : null;
          const isSpot = ac === "SPOT";
          const info = stmt.run(
            instrument,
            interval,
            normTs,
            c.open ?? c.close,
            c.high ?? c.close,
            c.low ?? c.close,
            c.close,
            isSpot ? null : c.volume ?? null,
            isSpot ? null : c.oi ?? null,
            isSpot ? null : c.bid ?? null,
            isSpot ? null : c.ask ?? null,
            c.receive_time ?? null,
            ac,
            c.underlying ?? null,
            (c as { finality?: string | null }).finality ?? null,
            source,
            fetchedAt
          );
          persistedCount += Number(info.changes ?? 0);
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      this.setKv(`history_meta:${instrument}:${interval}`, {
        instrument,
        interval,
        source,
        fetched_at: fetchedAt,
      });
      if (instrument === "BANKNIFTY-SPOT" && interval === "FIVE_MINUTE") {
        this.setKv("history_meta", { instrument, interval, source, fetched_at: fetchedAt });
      }
      return { attempted: candles.length, persisted: persistedCount, failed: 0 };
    } catch (err) {
      this.recordDbError("saveHistoryCandles", err);
      return {
        attempted: candles.length,
        persisted: 0,
        failed: candles.length,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  loadHistoryCandles(instrument = "BANKNIFTY-SPOT", interval = "FIVE_MINUTE"): {
    instrument: string;
    interval: string;
    source: string;
    fetched_at?: string;
    candles: RawRow[];
  } | null {
    if (!this.db) return null;
    try {
      const meta = this.getKv<{
        instrument?: string;
        interval?: string;
        source?: string;
        fetched_at?: string;
      }>(`history_meta:${instrument}:${interval}`);
      const rows = this.db
        .prepare(
          `SELECT instrument, timestamp, open, high, low, close, volume, oi, bid, ask, receive_time, asset_class, underlying, finality, source, fetched_at
           FROM history_candles WHERE instrument = ? AND interval = ? ORDER BY timestamp ASC`
        )
        .all(instrument, interval) as Array<Record<string, unknown>>;
      if (!rows.length) return null;
      const instUpper = instrument.toUpperCase();
      const inferredUnderlying = instUpper.split("-")[0] || (instUpper.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY");
      const inferredAssetClass: RawRow["asset_class"] = instUpper.startsWith("MCX-")
        ? "COMMODITY"
        : instUpper.includes("-FUT")
        ? "FUTURES"
        : instUpper.includes("-CE-") || instUpper.includes("-PE-") || instUpper.endsWith("-CE") || instUpper.endsWith("-PE")
        ? "OPTIONS"
        : instUpper.endsWith("-EQ") || (!instUpper.endsWith("-SPOT") && instUpper !== "INDIA-VIX")
        ? "EQUITY"
        : "SPOT";
      const dedupeByEpoch = new Map<number, RawRow>();
      const fallbackRows: RawRow[] = [];
      for (const r of rows) {
        const rawTs = String(r.timestamp);
        const ms = Date.parse(rawTs);
        const normTs = Number.isFinite(ms) ? new Date(ms).toISOString() : rawTs;
        const rowAsset = (r.asset_class ? String(r.asset_class).toUpperCase() : inferredAssetClass) as RawRow["asset_class"];
        const isSpot = rowAsset === "SPOT";
        const candle: RawRow = {
          timestamp: normTs,
          instrument: String(r.instrument),
          asset_class: rowAsset,
          underlying: r.underlying ? String(r.underlying) : inferredUnderlying,
          open: Number(r.open),
          high: Number(r.high),
          low: Number(r.low),
          close: Number(r.close),
          volume: isSpot ? null : r.volume != null ? Number(r.volume) : null,
          source: r.source ? String(r.source) : "ANGEL_ONE_HISTORICAL",
          evidence: "BROKER_HISTORICAL_CANDLE",
        };
        if (!isSpot) {
          if (r.oi != null) candle.oi = Number(r.oi);
          if (r.bid != null) candle.bid = Number(r.bid);
          if (r.ask != null) candle.ask = Number(r.ask);
        }
        if (r.receive_time != null) candle.receive_time = String(r.receive_time);
        if (Number.isFinite(ms)) dedupeByEpoch.set(ms, candle);
        else fallbackRows.push(candle);
      }
      const candles = [
        ...Array.from(dedupeByEpoch.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => v),
        ...fallbackRows,
      ];
      return {
        instrument: meta?.instrument || candles[0].instrument,
        interval: meta?.interval || interval,
        source: meta?.source || (rows[rows.length - 1].source ? String(rows[rows.length - 1].source) : "ANGEL_ONE_HISTORICAL"),
        fetched_at: meta?.fetched_at || (rows[rows.length - 1].fetched_at ? String(rows[rows.length - 1].fetched_at) : undefined),
        candles,
      };
    } catch {
      return null;
    }
  }

  listAvailableHistorySeries(): Array<{
    instrument: string;
    interval: string;
    asset_class: string;
    underlying: string;
    bars_count: number;
    from_ts: string;
    to_ts: string;
    source: string;
    fetched_at: string | null;
  }> {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare(
          `SELECT instrument, interval, COUNT(*) AS cnt, MIN(timestamp) AS min_ts, MAX(timestamp) AS max_ts,
                  MAX(source) AS src, MAX(fetched_at) AS f_at
           FROM history_candles
           GROUP BY instrument, interval
           ORDER BY instrument ASC, interval ASC`
        )
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => {
        const inst = String(r.instrument);
        const up = inst.toUpperCase();
        const assetClass = up.startsWith("MCX-")
          ? "COMMODITY"
          : up.includes("-FUT")
          ? "FUTURES"
          : up.includes("-CE-") || up.includes("-PE-") || up.endsWith("-CE") || up.endsWith("-PE")
          ? "OPTIONS"
          : up.endsWith("-EQ") || (!up.endsWith("-SPOT") && up !== "INDIA-VIX")
          ? "EQUITY"
          : "SPOT";
        return {
          instrument: inst,
          interval: String(r.interval),
          asset_class: assetClass,
          underlying: up.split("-")[0] || inst,
          bars_count: Number(r.cnt || 0),
          from_ts: String(r.min_ts || ""),
          to_ts: String(r.max_ts || ""),
          source: String(r.src || "ANGEL_ONE_HISTORICAL"),
          fetched_at: r.f_at ? String(r.f_at) : null,
        };
      });
    } catch {
      return [];
    }
  }

  insertResearchEvents(events: ResearchEvent[]): void {
    if (!this.db || !events.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO research_events (event_id, event_type, section, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `);
      const now = new Date().toISOString();
      this.db.exec("BEGIN");
      try {
        for (const ev of events) {
          stmt.run(
            ev.event_id,
            ev.event_type,
            ev.payload.section,
            JSON.stringify(ev.payload),
            now
          );
        }
        this.db.exec(
          "DELETE FROM research_events WHERE rowid NOT IN (SELECT rowid FROM research_events ORDER BY rowid DESC LIMIT 5000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("insertResearchEvents", err);
    }
  }

  loadRecentResearchEvents(limit = 1000): ResearchEvent[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare(
          "SELECT event_id, event_type, payload_json FROM research_events ORDER BY rowid DESC LIMIT ?"
        )
        .all(limit) as Array<{ event_id: string; event_type: string; payload_json: string }>;
      return rows.reverse().map((r) => ({
        event_id: r.event_id,
        event_type: r.event_type,
        payload: JSON.parse(r.payload_json),
      }));
    } catch {
      return [];
    }
  }

  insertDepthEvents(snapshots: DepthSnapshot[]): void {
    if (!this.db || !snapshots.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO depth_events (
          instrument, asset_class, timestamp, receive_time, bids_json, asks_json
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      try {
        for (const s of snapshots) {
          stmt.run(
            s.instrument,
            s.asset_class ?? null,
            s.timestamp,
            s.receive_time ?? null,
            JSON.stringify(s.bids || []),
            JSON.stringify(s.asks || [])
          );
        }
        this.db.exec(
          "DELETE FROM depth_events WHERE id NOT IN (SELECT id FROM depth_events ORDER BY id DESC LIMIT 3000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("insertDepthEvents", err);
    }
  }

  loadRecentDepthEvents(limit = 500): DepthSnapshot[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare(
          "SELECT instrument, asset_class, timestamp, receive_time, bids_json, asks_json FROM depth_events ORDER BY id DESC LIMIT ?"
        )
        .all(limit) as Array<Record<string, unknown>>;
      return rows.reverse().map((r) => ({
        instrument: String(r.instrument),
        asset_class: r.asset_class ? String(r.asset_class) : undefined,
        timestamp: String(r.timestamp),
        receive_time: r.receive_time ? String(r.receive_time) : undefined,
        bids: JSON.parse(String(r.bids_json || "[]")),
        asks: JSON.parse(String(r.asks_json || "[]")),
      }));
    } catch {
      return [];
    }
  }

  saveActiveSignal(sig: Record<string, unknown>): void {
    if (!this.db) return;
    try {
      const inst = String(sig.instrument || "");
      const inferredAsset =
        sig.asset_class
          ? String(sig.asset_class)
          : inst.endsWith("-EQ")
          ? "EQUITY"
          : inst.includes("-CE-") || inst.includes("-PE-")
          ? "OPTIONS"
          : "FUTURES";
      this.db
        .prepare(
          `INSERT OR REPLACE INTO active_signals (
            signal_id, underlying, asset_class, instrument, expiry, direction, timeframe, signal_time,
            entry, research_reference_price, simulated_fill_price, stop_loss, initial_stop_loss, expected_stop_price,
            stop_transitions_json, processed_lifecycle_events_json, targets_json, risk_points, reward_ratio,
            zone, depth_status, lot_size, quantity, state, outcome, exit_classification, exit_reason,
            exit_price, exit_time, exit_quote_time, exit_quote_price, slippage_points,
            pnl_points, gross_pnl_points, estimated_cost_points, net_pnl_points,
            gross_pnl_inr, estimated_cost_inr, net_pnl_inr, unrealized_pnl_points,
            eligibility_status, eligibility_reasons_json, telegram_status, rationale
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(sig.signal_id),
          String(sig.underlying || (inst.startsWith("NIFTY") ? "NIFTY" : inst.endsWith("-EQ") ? "EQUITY" : "BANKNIFTY")),
          inferredAsset,
          inst,
          sig.expiry ? String(sig.expiry) : null,
          String(sig.direction || ""),
          String(sig.timeframe || "5m"),
          String(sig.signal_time || new Date().toISOString()),
          Number(sig.entry || 0),
          sig.research_reference_price != null ? Number(sig.research_reference_price) : null,
          sig.simulated_fill_price != null ? Number(sig.simulated_fill_price) : null,
          Number(sig.stop_loss || 0),
          sig.initial_stop_loss != null ? Number(sig.initial_stop_loss) : Number(sig.stop_loss || 0),
          sig.expected_stop_price != null ? Number(sig.expected_stop_price) : null,
          JSON.stringify(Array.isArray(sig.stop_transitions) ? sig.stop_transitions : []),
          JSON.stringify(Array.isArray(sig.processed_lifecycle_events) ? sig.processed_lifecycle_events : []),
          JSON.stringify(sig.targets || []),
          sig.risk_points != null ? Number(sig.risk_points) : null,
          sig.reward_ratio != null ? Number(sig.reward_ratio) : null,
          sig.zone ? String(sig.zone) : null,
          sig.depth_status ? String(sig.depth_status) : null,
          sig.lot_size != null ? Number(sig.lot_size) : null,
          sig.quantity != null ? Number(sig.quantity) : null,
          String(sig.state || "ACTIVE"),
          String(sig.outcome || "PENDING"),
          sig.exit_classification ? String(sig.exit_classification) : null,
          sig.exit_reason ? String(sig.exit_reason) : null,
          sig.exit_price != null ? Number(sig.exit_price) : null,
          sig.exit_time ? String(sig.exit_time) : null,
          sig.exit_quote_time ? String(sig.exit_quote_time) : null,
          sig.exit_quote_price != null ? Number(sig.exit_quote_price) : null,
          sig.slippage_points != null ? Number(sig.slippage_points) : null,
          sig.pnl_points != null ? Number(sig.pnl_points) : null,
          sig.gross_pnl_points != null ? Number(sig.gross_pnl_points) : null,
          sig.estimated_cost_points != null ? Number(sig.estimated_cost_points) : null,
          sig.net_pnl_points != null ? Number(sig.net_pnl_points) : null,
          sig.gross_pnl_inr != null ? Number(sig.gross_pnl_inr) : null,
          sig.estimated_cost_inr != null ? Number(sig.estimated_cost_inr) : null,
          sig.net_pnl_inr != null ? Number(sig.net_pnl_inr) : null,
          sig.unrealized_pnl_points != null ? Number(sig.unrealized_pnl_points) : null,
          sig.signal_eligibility ? String(sig.signal_eligibility) : null,
          JSON.stringify(Array.isArray(sig.eligibility_reasons) ? sig.eligibility_reasons : []),
          sig.telegram_status ? String(sig.telegram_status) : null,
          sig.rationale ? String(sig.rationale) : null
        );
    } catch (err) {
      this.recordDbError("saveActiveSignal", err);
    }
  }

  deleteActiveSignal(signalId: string): void {
    if (!this.db) return;
    try {
      this.db.prepare("DELETE FROM active_signals WHERE signal_id = ?").run(signalId);
    } catch (err) {
      this.recordDbError("deleteActiveSignal", err);
    }
  }

  loadActiveSignals(): Array<Record<string, unknown>> {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM active_signals ORDER BY signal_time ASC")
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => {
        const inst = String(r.instrument || "");
        const inferredAsset = r.asset_class
          ? String(r.asset_class)
          : inst.endsWith("-EQ")
          ? "EQUITY"
          : inst.includes("-CE-") || inst.includes("-PE-")
          ? "OPTIONS"
          : "FUTURES";
        return {
          signal_id: r.signal_id,
          underlying: r.underlying || (inst.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY"),
          asset_class: inferredAsset,
          instrument: r.instrument,
          expiry: r.expiry ?? null,
          direction: r.direction,
          timeframe: r.timeframe || "5m",
          signal_time: r.signal_time,
          entry: Number(r.entry),
          research_reference_price: r.research_reference_price != null ? Number(r.research_reference_price) : null,
          simulated_fill_price: r.simulated_fill_price != null ? Number(r.simulated_fill_price) : null,
          stop_loss: Number(r.stop_loss),
          initial_stop_loss: r.initial_stop_loss != null ? Number(r.initial_stop_loss) : Number(r.stop_loss),
          expected_stop_price: r.expected_stop_price != null ? Number(r.expected_stop_price) : null,
          stop_transitions: r.stop_transitions_json ? JSON.parse(String(r.stop_transitions_json)) : [],
          processed_lifecycle_events: r.processed_lifecycle_events_json ? JSON.parse(String(r.processed_lifecycle_events_json)) : [],
          targets: JSON.parse(String(r.targets_json || "[]")),
          risk_points: r.risk_points != null ? Number(r.risk_points) : null,
          reward_ratio: r.reward_ratio != null ? Number(r.reward_ratio) : null,
          zone: r.zone,
          depth_status: r.depth_status,
          lot_size: r.lot_size != null ? Number(r.lot_size) : null,
          quantity: r.quantity != null ? Number(r.quantity) : null,
          state: r.state,
          outcome: r.outcome || "PENDING",
          exit_classification: r.exit_classification ?? null,
          exit_reason: r.exit_reason ?? null,
          exit_price: r.exit_price != null ? Number(r.exit_price) : null,
          exit_time: r.exit_time ?? null,
          exit_quote_time: r.exit_quote_time ?? null,
          exit_quote_price: r.exit_quote_price != null ? Number(r.exit_quote_price) : null,
          slippage_points: r.slippage_points != null ? Number(r.slippage_points) : null,
          pnl_points: r.pnl_points != null ? Number(r.pnl_points) : null,
          gross_pnl_points: r.gross_pnl_points != null ? Number(r.gross_pnl_points) : null,
          estimated_cost_points: r.estimated_cost_points != null ? Number(r.estimated_cost_points) : null,
          net_pnl_points: r.net_pnl_points != null ? Number(r.net_pnl_points) : null,
          gross_pnl_inr: r.gross_pnl_inr != null ? Number(r.gross_pnl_inr) : null,
          estimated_cost_inr: r.estimated_cost_inr != null ? Number(r.estimated_cost_inr) : null,
          net_pnl_inr: r.net_pnl_inr != null ? Number(r.net_pnl_inr) : null,
          unrealized_pnl_points: r.unrealized_pnl_points != null ? Number(r.unrealized_pnl_points) : null,
          signal_eligibility: r.eligibility_status ?? undefined,
          eligibility_reasons: r.eligibility_reasons_json ? JSON.parse(String(r.eligibility_reasons_json)) : undefined,
          telegram_status: r.telegram_status ?? null,
          rationale: r.rationale ?? null,
        };
      });
    } catch {
      return [];
    }
  }

  saveConfigVersion(version: string, configHash: string): void {
    if (!this.db) return;
    try {
      this.db
        .prepare("INSERT INTO config_versions (version, config_hash, recorded_at) VALUES (?, ?, ?)")
        .run(version, configHash, new Date().toISOString());
    } catch (err) {
      this.recordDbError("saveConfigVersion", err);
    }
  }

  appendLifecycleTransitions(records: LifecycleTransitionRecord[]): number {
    if (!this.db || !records.length) return 0;
    let inserted = 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO lifecycle_transitions (
          transition_id, object_type, object_id, previous_state, next_state, reason,
          event_time, receive_time, detection_time, recording_time, confirmation_time,
          evidence_ids_json, code_version, config_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const now = new Date().toISOString();
      this.db.exec("BEGIN");
      try {
        for (const r of records) {
          const info = stmt.run(
            r.transition_id,
            r.object_type,
            r.object_id,
            r.previous_state,
            r.next_state,
            r.reason,
            r.event_time,
            r.receive_time,
            r.detection_time ?? r.receive_time,
            r.recording_time ?? now,
            r.confirmation_time ?? null,
            JSON.stringify(r.evidence_ids || []),
            r.code_version,
            r.config_version
          );
          if (info.changes > 0) inserted++;
        }
        this.db.exec(
          "DELETE FROM lifecycle_transitions WHERE rowid NOT IN (SELECT rowid FROM lifecycle_transitions ORDER BY rowid DESC LIMIT 5000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("appendLifecycleTransitions", err);
    }
    return inserted;
  }

  loadLifecycleTransitions(limit = 200): LifecycleTransitionRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM lifecycle_transitions ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.reverse().map((r) => ({
        transition_id: String(r.transition_id),
        object_type: String(r.object_type) as LifecycleTransitionRecord["object_type"],
        object_id: String(r.object_id),
        previous_state: r.previous_state ? String(r.previous_state) : null,
        next_state: String(r.next_state),
        reason: String(r.reason),
        event_time: String(r.event_time),
        receive_time: String(r.receive_time),
        detection_time: r.detection_time ? String(r.detection_time) : undefined,
        recording_time: r.recording_time ? String(r.recording_time) : undefined,
        confirmation_time: r.confirmation_time ? String(r.confirmation_time) : null,
        evidence_ids: JSON.parse(String(r.evidence_ids_json || "[]")),
        code_version: String(r.code_version),
        config_version: String(r.config_version),
      }));
    } catch {
      return [];
    }
  }

  saveScenarioCases(cases: ScenarioMatchCandidate[]): void {
    if (!this.db || !cases.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO scenario_cases (
          case_id, scenario_id, semantic_version, family, direction, lifecycle_state, payload_json, detected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      try {
        for (const c of cases) {
          stmt.run(
            c.case_id,
            c.scenario_id,
            c.semantic_version,
            c.family,
            c.direction,
            c.lifecycle_state,
            JSON.stringify(c),
            c.detected_at
          );
        }
        this.db.exec(
          "DELETE FROM scenario_cases WHERE rowid NOT IN (SELECT rowid FROM scenario_cases ORDER BY rowid DESC LIMIT 5000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("saveScenarioCases", err);
    }
  }

  loadScenarioCases(limit = 500): ScenarioMatchCandidate[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT payload_json FROM scenario_cases ORDER BY detected_at DESC LIMIT ?")
        .all(limit) as Array<{ payload_json: string }>;
      return rows
        .map((r) => {
          try {
            return JSON.parse(r.payload_json) as ScenarioMatchCandidate;
          } catch {
            return null;
          }
        })
        .filter((x): x is ScenarioMatchCandidate => Boolean(x));
    } catch {
      return [];
    }
  }

  loadConfirmedScenarioCases(limit = 500): ScenarioMatchCandidate[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT payload_json FROM scenario_cases WHERE lifecycle_state = 'CONFIRMED-AS-RESEARCH' ORDER BY detected_at DESC LIMIT ?")
        .all(limit) as Array<{ payload_json: string }>;
      return rows
        .map((r) => {
          try {
            return JSON.parse(r.payload_json) as ScenarioMatchCandidate;
          } catch {
            return null;
          }
        })
        .filter((x): x is ScenarioMatchCandidate => Boolean(x));
    } catch {
      return [];
    }
  }

  getScenarioSummary(): {
    total_cases: number;
    confirmed_count: number;
    total_attributions: number;
    historical_live_cases: number;
    synthetic_benchmark_cases: number;
    by_state: Record<string, number>;
    by_family: Record<string, { total: number; confirmed: number }>;
  } {
    const by_state: Record<string, number> = {};
    const by_family: Record<string, { total: number; confirmed: number }> = {};
    let total_cases = 0;
    let confirmed_count = 0;
    let total_attributions = 0;
    let historical_live_cases = 0;
    let synthetic_benchmark_cases = 0;
    if (!this.db) {
      return {
        total_cases,
        confirmed_count,
        total_attributions,
        historical_live_cases,
        synthetic_benchmark_cases,
        by_state,
        by_family,
      };
    }
    try {
      const stateRows = this.db
        .prepare("SELECT lifecycle_state, COUNT(*) AS cnt FROM scenario_cases GROUP BY lifecycle_state")
        .all() as Array<{ lifecycle_state: string; cnt: number }>;
      for (const r of stateRows) {
        const st = String(r.lifecycle_state || "UNKNOWN");
        const cnt = Number(r.cnt || 0);
        by_state[st] = cnt;
        total_cases += cnt;
        if (st === "CONFIRMED-AS-RESEARCH") confirmed_count = cnt;
      }
      const famRows = this.db
        .prepare("SELECT family, lifecycle_state, COUNT(*) AS cnt FROM scenario_cases GROUP BY family, lifecycle_state")
        .all() as Array<{ family: string; lifecycle_state: string; cnt: number }>;
      for (const r of famRows) {
        const fam = String(r.family || "UNKNOWN");
        const cnt = Number(r.cnt || 0);
        if (!by_family[fam]) by_family[fam] = { total: 0, confirmed: 0 };
        by_family[fam].total += cnt;
        if (String(r.lifecycle_state) === "CONFIRMED-AS-RESEARCH") {
          by_family[fam].confirmed += cnt;
        }
      }
      const synthRow = this.db
        .prepare("SELECT COUNT(*) AS cnt FROM scenario_cases WHERE payload_json LIKE '%SYNTHETIC_BENCHMARK%'")
        .get() as { cnt?: number } | undefined;
      synthetic_benchmark_cases = Number(synthRow?.cnt || 0);
      historical_live_cases = Math.max(0, total_cases - synthetic_benchmark_cases);
      const attrRow = this.db
        .prepare("SELECT COUNT(*) AS cnt FROM outcome_attributions")
        .get() as { cnt?: number } | undefined;
      total_attributions = Number(attrRow?.cnt || 0);
    } catch {
      // non-fatal
    }
    return {
      total_cases,
      confirmed_count,
      total_attributions,
      historical_live_cases,
      synthetic_benchmark_cases,
      by_state,
      by_family,
    };
  }

  saveOutcomeAttributions(records: OutcomeAttributionRecord[]): void {
    if (!this.db || !records.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO outcome_attributions (
          attribution_id, case_id, scenario_id, signal_time, outcome_window_bars, resolved_at,
          max_favorable_excursion, max_adverse_excursion, forward_return_pts, outcome_label, regime_tag, evidence_class
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      try {
        for (const a of records) {
          const sMs = Date.parse(a.signal_time);
          const rMs = Date.parse(a.resolved_at);
          if (a.outcome_label !== "UNRESOLVED" && (!Number.isFinite(sMs) || !Number.isFinite(rMs) || rMs <= sMs)) {
            continue;
          }
          stmt.run(
            a.attribution_id,
            a.case_id,
            a.scenario_id,
            Number.isFinite(sMs) ? new Date(sMs).toISOString() : a.signal_time,
            a.outcome_window_bars,
            Number.isFinite(rMs) ? new Date(rMs).toISOString() : a.resolved_at,
            a.max_favorable_excursion,
            a.max_adverse_excursion,
            a.forward_return_pts,
            a.outcome_label,
            a.regime_tag ?? "UNKNOWN",
            a.evidence_class
          );
        }
        this.db.exec(
          "DELETE FROM outcome_attributions WHERE rowid NOT IN (SELECT rowid FROM outcome_attributions ORDER BY rowid DESC LIMIT 5000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("saveOutcomeAttributions", err);
    }
  }

  loadOutcomeAttributions(limit = 500): OutcomeAttributionRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM outcome_attributions ORDER BY resolved_at DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      const out: OutcomeAttributionRecord[] = [];
      for (const r of rows) {
        const sigRaw = String(r.signal_time);
        const resRaw = String(r.resolved_at);
        const sMs = Date.parse(sigRaw);
        const rMs = Date.parse(resRaw);
        const lbl = String(r.outcome_label) as OutcomeAttributionRecord["outcome_label"];
        if (lbl !== "UNRESOLVED" && Number.isFinite(sMs) && Number.isFinite(rMs) && rMs <= sMs) {
          continue;
        }
        out.push({
          attribution_id: String(r.attribution_id),
          case_id: String(r.case_id),
          scenario_id: String(r.scenario_id),
          signal_time: Number.isFinite(sMs) ? new Date(sMs).toISOString() : sigRaw,
          outcome_window_bars: Number(r.outcome_window_bars),
          resolved_at: Number.isFinite(rMs) ? new Date(rMs).toISOString() : resRaw,
          max_favorable_excursion: Number(r.max_favorable_excursion),
          max_adverse_excursion: Number(r.max_adverse_excursion),
          forward_return_pts: Number(r.forward_return_pts),
          outcome_label: lbl,
          regime_tag: r.regime_tag ? String(r.regime_tag) : undefined,
          evidence_class: "DERIVED",
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  integrityCheck(): { ok: boolean; result: string; size_bytes: number } {
    if (!this.db) this.connect();
    if (!this.db) {
      return { ok: false, result: this.initError || "Database disconnected", size_bytes: 0 };
    }
    try {
      const row = this.db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined;
      const result = row?.integrity_check || "unknown";
      const size = fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0;
      return { ok: result.toLowerCase() === "ok", result, size_bytes: size };
    } catch (err) {
      return {
        ok: false,
        result: err instanceof Error ? err.message : String(err),
        size_bytes: 0,
      };
    }
  }

  createBackup(backupDir = path.join(DATA_DIR, "backups")): {
    ok: boolean;
    backup_path: string;
    sha256: string;
    size_bytes: number;
    created_at: string;
  } {
    if (!this.db) this.connect();
    if (!this.db) throw new Error("Database unavailable for backup.");
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = path.join(backupDir, `bnf_research_${stamp}.sqlite`);
    const escaped = dest.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
    const buf = fs.readFileSync(dest);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const manifest = {
      backup_path: dest,
      sha256,
      size_bytes: buf.length,
      created_at: new Date().toISOString(),
    };
    fs.writeFileSync(`${dest}.manifest.json`, JSON.stringify(manifest, null, 2), { encoding: "utf-8", mode: 0o600 });
    return { ok: true, ...manifest };
  }

  restoreBackup(backupPath: string, allowedRootDir?: string): {
    ok: boolean;
    restored_from: string;
    preserved_copy: string;
    integrity: string;
  } {
    const resolved = path.resolve(backupPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Backup file not found: ${resolved}`);
    }
    const realResolved = fs.realpathSync(resolved);
    if (allowedRootDir) {
      const realRoot = fs.realpathSync(path.resolve(allowedRootDir));
      if (!realResolved.startsWith(realRoot + path.sep) && realResolved !== realRoot) {
        throw new Error("Restore backup target resolves outside allowed backup directory.");
      }
    }
    // Validate backup SQLite integrity before replacing current database
    const probe = new DatabaseSync(realResolved, { open: true, readOnly: true });
    let probeCheck = "unknown";
    try {
      const row = probe.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined;
      probeCheck = row?.integrity_check || "failed";
      if (probeCheck.toLowerCase() !== "ok") {
        throw new Error(`Backup failed integrity check: ${probeCheck}`);
      }
    } finally {
      probe.close();
    }

    const preserved = `${this.dbPath}.pre-restore-${Date.now()}.bak`;
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
    }
    if (fs.existsSync(this.dbPath)) {
      fs.copyFileSync(this.dbPath, preserved);
    }
    fs.copyFileSync(realResolved, this.dbPath);
    this.connect();
    const check = this.integrityCheck();
    if (!check.ok) {
      throw new Error(`Restored DB failed integrity check: ${check.result}`);
    }
    return {
      ok: true,
      restored_from: realResolved,
      preserved_copy: preserved,
      integrity: check.result,
    };
  }

  insertQuarantinedRecords(records: QuarantinedRecord[]): void {
    if (!this.db || !records.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO quarantined_records (
          quarantine_id, quarantined_at, asset_class, instrument, timestamp, reason, raw_ref
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      try {
        for (const r of records) {
          stmt.run(r.quarantine_id, r.quarantined_at, r.asset_class, r.instrument, r.timestamp, r.reason, r.raw_ref);
        }
        this.db.exec(
          "DELETE FROM quarantined_records WHERE rowid NOT IN (SELECT rowid FROM quarantined_records ORDER BY rowid DESC LIMIT 2000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("insertQuarantinedRecords", err);
    }
  }

  loadQuarantinedRecords(limit = 50): QuarantinedRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM quarantined_records ORDER BY quarantined_at DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        quarantine_id: String(r.quarantine_id),
        quarantined_at: String(r.quarantined_at),
        asset_class: String(r.asset_class),
        instrument: String(r.instrument),
        timestamp: r.timestamp ? String(r.timestamp) : null,
        reason: String(r.reason),
        raw_ref: String(r.raw_ref),
      }));
    } catch {
      return [];
    }
  }

  recordAlertAttempt(record: AlertDeliveryRecord): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO alert_ledger (alert_id, signal_id, channel, alert_category, state, created_at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)"
        )
        .run(
          record.alert_id,
          record.signal_id,
          record.channel,
          record.alert_category || "RESEARCH_EVENT",
          record.state,
          record.created_at,
          record.detail
        );
      if (record.signal_id && record.signal_id !== "MANUAL") {
        if (record.state === "SENT" || record.state === "PENDING" || record.state === "RETRYING") {
          this.db
            .prepare(
              "INSERT OR REPLACE INTO alert_dedupe (signal_id, channel, state, alert_id, updated_at) VALUES (?, ?, ?, ?, ?)"
            )
            .run(record.signal_id, record.channel, record.state, record.alert_id, record.created_at);
        } else if (record.state === "FAILED") {
          this.db
            .prepare(
              "UPDATE alert_dedupe SET state = 'FAILED', alert_id = ?, updated_at = ? WHERE signal_id = ? AND state IN ('PENDING', 'RETRYING')"
            )
            .run(record.alert_id, record.created_at, record.signal_id);
        }
      }
      this.db.exec(
        "DELETE FROM alert_ledger WHERE rowid NOT IN (SELECT rowid FROM alert_ledger ORDER BY rowid DESC LIMIT 2000)"
      );
    } catch (err) {
      this.recordDbError("recordAlertAttempt", err);
    }
  }

  isAlertDuplicate(signalId: string): boolean {
    if (!this.db || !signalId || signalId === "MANUAL") return false;
    try {
      const dedupeRow = this.db
        .prepare("SELECT state FROM alert_dedupe WHERE signal_id = ? AND state IN ('SENT', 'PENDING', 'RETRYING') LIMIT 1")
        .get(signalId) as { state?: string } | undefined;
      if (dedupeRow?.state) return true;
      const ledgerRow = this.db
        .prepare("SELECT state FROM alert_ledger WHERE signal_id = ? AND state IN ('SENT', 'PENDING', 'RETRYING') LIMIT 1")
        .get(signalId) as { state?: string } | undefined;
      return Boolean(ledgerRow?.state);
    } catch {
      return false;
    }
  }

  reserveAlertDispatch(
    signalId: string,
    channel: "TELEGRAM",
    alertId: string,
    nowIso: string,
    detail: string,
    alertCategory: AlertDeliveryRecord["alert_category"] = "RESEARCH_EVENT"
  ): { reserved: boolean; existing_state?: string } {
    if (!this.db || !signalId || signalId === "MANUAL") {
      if (this.db) {
        this.recordAlertAttempt({
          alert_id: alertId,
          signal_id: signalId,
          channel,
          alert_category: alertCategory,
          state: "PENDING",
          created_at: nowIso,
          detail,
        });
      }
      return { reserved: true };
    }
    try {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const existingDedupe = this.db
          .prepare("SELECT state FROM alert_dedupe WHERE signal_id = ? AND state IN ('SENT', 'PENDING', 'RETRYING') LIMIT 1")
          .get(signalId) as { state?: string } | undefined;
        const existingLedger = existingDedupe?.state
          ? existingDedupe
          : (this.db
              .prepare("SELECT state FROM alert_ledger WHERE signal_id = ? AND state IN ('SENT', 'PENDING', 'RETRYING') LIMIT 1")
              .get(signalId) as { state?: string } | undefined);
        if (existingLedger?.state) {
          this.db.exec("COMMIT");
          return { reserved: false, existing_state: String(existingLedger.state) };
        }
        this.db
          .prepare(
            "INSERT OR REPLACE INTO alert_dedupe (signal_id, channel, state, alert_id, updated_at) VALUES (?, ?, 'PENDING', ?, ?)"
          )
          .run(signalId, channel, alertId, nowIso);
        this.db
          .prepare(
            "INSERT OR REPLACE INTO alert_ledger (alert_id, signal_id, channel, alert_category, state, created_at, detail) VALUES (?, ?, ?, ?, 'PENDING', ?, ?)"
          )
          .run(alertId, signalId, channel, alertCategory, nowIso, detail);
        this.db.exec("COMMIT");
        return { reserved: true };
      } catch (err) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // ignore
        }
        throw err;
      }
    } catch (err) {
      this.recordDbError("reserveAlertDispatch", err);
      return { reserved: true };
    }
  }

  finalizeAlertReservation(
    signalId: string,
    channel: "TELEGRAM",
    state: "SENT" | "FAILED" | "RETRYING" | "SUPPRESSED_DUPLICATE" | "BLOCKED_VALIDATOR",
    alertId: string,
    nowIso: string,
    detail: string,
    alertCategory: AlertDeliveryRecord["alert_category"] = "RESEARCH_EVENT"
  ): void {
    this.recordAlertAttempt({
      alert_id: alertId,
      signal_id: signalId,
      channel,
      alert_category: alertCategory,
      state,
      created_at: nowIso,
      detail,
    });
  }

  loadPersistedAlertSignalIds(): string[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare(
          "SELECT DISTINCT signal_id FROM alert_dedupe WHERE state IN ('SENT', 'PENDING', 'RETRYING') UNION SELECT DISTINCT signal_id FROM alert_ledger WHERE state IN ('SENT', 'PENDING', 'RETRYING')"
        )
        .all() as Array<{ signal_id?: unknown }>;
      return rows
        .map((r) => String(r.signal_id || "").trim())
        .filter((id) => id.length > 0 && id !== "MANUAL");
    } catch {
      return [];
    }
  }

  loadAlertLedger(limit = 50): AlertDeliveryRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM alert_ledger ORDER BY created_at DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        alert_id: String(r.alert_id),
        signal_id: String(r.signal_id),
        channel: String(r.channel) as "TELEGRAM",
        alert_category: r.alert_category ? (String(r.alert_category) as AlertDeliveryRecord["alert_category"]) : "RESEARCH_EVENT",
        state: String(r.state) as AlertDeliveryRecord["state"],
        created_at: String(r.created_at),
        detail: String(r.detail),
      }));
    } catch {
      return [];
    }
  }

  saveRegimeTransitions(records: RegimeTransitionRecord[]): void {
    if (!this.db || !records.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO regime_transitions (
          transition_id, dimension, from_regime, to_regime, timestamp, timeframe, evidence_class, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      try {
        for (const r of records) {
          stmt.run(
            r.transition_id,
            r.dimension,
            r.from_regime ?? null,
            r.to_regime,
            r.timestamp,
            r.timeframe,
            r.evidence_class,
            r.reason
          );
        }
        this.db.exec(
          "DELETE FROM regime_transitions WHERE rowid NOT IN (SELECT rowid FROM regime_transitions ORDER BY rowid DESC LIMIT 1000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("saveRegimeTransitions", err);
    }
  }

  loadRegimeTransitions(limit = 100): RegimeTransitionRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM regime_transitions ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.reverse().map((r) => ({
        transition_id: String(r.transition_id),
        dimension: String(r.dimension) as RegimeTransitionRecord["dimension"],
        from_regime: r.from_regime ? String(r.from_regime) : null,
        to_regime: String(r.to_regime),
        timestamp: String(r.timestamp),
        timeframe: String(r.timeframe),
        evidence_class: String(r.evidence_class) as RegimeTransitionRecord["evidence_class"],
        reason: String(r.reason),
      }));
    } catch {
      return [];
    }
  }

  saveBarRevisions(records: BarRevisionEvent[]): void {
    if (!this.db || !records.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO bar_revisions (
          revision_id, instrument, asset_class, timeframe, bar_time, previous_close, revised_close, received_at, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      try {
        for (const r of records) {
          stmt.run(
            r.revision_id,
            r.instrument,
            r.asset_class,
            r.timeframe,
            r.bar_time,
            r.previous_close,
            r.revised_close,
            r.received_at,
            r.reason
          );
        }
        this.db.exec(
          "DELETE FROM bar_revisions WHERE rowid NOT IN (SELECT rowid FROM bar_revisions ORDER BY rowid DESC LIMIT 500)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("saveBarRevisions", err);
    }
  }

  loadBarRevisions(limit = 100): BarRevisionEvent[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM bar_revisions ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.reverse().map((r) => ({
        revision_id: String(r.revision_id),
        instrument: String(r.instrument),
        asset_class: String(r.asset_class),
        timeframe: String(r.timeframe) as BarRevisionEvent["timeframe"],
        bar_time: String(r.bar_time),
        previous_close: Number(r.previous_close),
        revised_close: Number(r.revised_close),
        received_at: String(r.received_at),
        reason: String(r.reason),
      }));
    } catch {
      return [];
    }
  }

  saveProvisionalDiscoveries(records: ProvisionalDiscoveryCandidate[]): void {
    if (!this.db || !records.length) return;
    try {
      const stmt = this.db.prepare(`
        INSERT INTO provisional_discoveries (
          candidate_id, version, pattern_fingerprint, event_sequence_json, event_refs_json,
          sample_count, baseline_frequency, false_discovery_review, review_status, limitations_json,
          first_seen, last_seen
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(candidate_id) DO UPDATE SET
          sample_count = MAX(provisional_discoveries.sample_count, excluded.sample_count),
          event_refs_json = excluded.event_refs_json,
          baseline_frequency = COALESCE(excluded.baseline_frequency, provisional_discoveries.baseline_frequency),
          false_discovery_review = COALESCE(excluded.false_discovery_review, provisional_discoveries.false_discovery_review),
          last_seen = excluded.last_seen
      `);
      this.db.exec("BEGIN");
      try {
        for (const r of records) {
          stmt.run(
            r.candidate_id,
            r.version,
            r.pattern_fingerprint,
            JSON.stringify(r.event_sequence || []),
            JSON.stringify(r.event_refs || []),
            r.sample_count,
            r.baseline_frequency ?? null,
            r.false_discovery_review ?? null,
            r.review_status || "PROVISIONAL",
            JSON.stringify(r.limitations || []),
            r.first_seen,
            r.last_seen
          );
        }
        this.db.exec(
          "DELETE FROM provisional_discoveries WHERE rowid NOT IN (SELECT rowid FROM provisional_discoveries ORDER BY rowid DESC LIMIT 250)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("saveProvisionalDiscoveries", err);
    }
  }

  updateProvisionalReviewStatus(
    candidateId: string,
    reviewStatus: ProvisionalReviewStatus,
    reviewNote?: string
  ): ProvisionalDiscoveryCandidate | null {
    if (!this.db) return null;
    try {
      const existing = this.db
        .prepare("SELECT * FROM provisional_discoveries WHERE candidate_id = ?")
        .get(candidateId) as Record<string, unknown> | undefined;
      if (!existing) return null;
      const nextNote = reviewNote
        ? `${reviewStatus}: ${reviewNote}`
        : String(existing.false_discovery_review || `${reviewStatus} via operator review`);
      this.db
        .prepare(
          "UPDATE provisional_discoveries SET review_status = ?, false_discovery_review = ? WHERE candidate_id = ?"
        )
        .run(reviewStatus, nextNote, candidateId);
      const updated = this.loadProvisionalDiscoveries(250).find((c) => c.candidate_id === candidateId) || null;
      return updated;
    } catch (err) {
      this.recordDbError("updateProvisionalReviewStatus", err);
      return null;
    }
  }

  loadProvisionalDiscoveries(limit = 50): ProvisionalDiscoveryCandidate[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM provisional_discoveries ORDER BY last_seen DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        const rawStatus = String(r.review_status || "PROVISIONAL");
        const validStatus: ProvisionalReviewStatus =
          rawStatus === "REVIEWED_APPROVED" || rawStatus === "REJECTED_NOISE"
            ? rawStatus
            : "PROVISIONAL";
        return {
          candidate_id: String(r.candidate_id),
          version: String(r.version),
          pattern_fingerprint: String(r.pattern_fingerprint),
          event_sequence: JSON.parse(String(r.event_sequence_json || "[]")),
          event_refs: JSON.parse(String(r.event_refs_json || "[]")),
          sample_count: Number(r.sample_count),
          baseline_frequency: r.baseline_frequency != null ? Number(r.baseline_frequency) : null,
          false_discovery_review: r.false_discovery_review ? String(r.false_discovery_review) : undefined,
          review_status: validStatus,
          limitations: JSON.parse(String(r.limitations_json || "[]")),
          first_seen: String(r.first_seen),
          last_seen: String(r.last_seen),
        };
      });
    } catch {
      return [];
    }
  }

  saveBacktestRun(run: SavedBacktestRun): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO backtest_runs (
            run_id, created_at, underlying, asset_class, instrument, timeframe, variant,
            sample_size, expectancy_pts, win_rate_pct, max_drawdown_pts, calibration_status, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          run.run_id,
          run.created_at,
          run.underlying,
          run.asset_class,
          run.instrument,
          run.timeframe,
          run.variant,
          run.sample_size,
          run.expectancy_pts,
          run.win_rate_pct,
          run.max_drawdown_pts,
          run.calibration_status,
          JSON.stringify(run)
        );
      this.db.exec(
        "DELETE FROM backtest_runs WHERE rowid NOT IN (SELECT rowid FROM backtest_runs ORDER BY created_at DESC LIMIT 300)"
      );
    } catch (err) {
      this.recordDbError("saveBacktestRun", err);
    }
  }

  loadBacktestRuns(limit = 50): SavedBacktestRun[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT payload_json FROM backtest_runs ORDER BY created_at DESC LIMIT ?")
        .all(limit) as Array<{ payload_json: string }>;
      return rows.map((r) => JSON.parse(r.payload_json) as SavedBacktestRun);
    } catch {
      return [];
    }
  }

  saveMarketConditions(seeds: MarketConditionSeed[]): number {
    if (!this.db || !seeds.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO market_condition_library (
          condition_id, family, scenario_id, title, regime, direction, source, timeframe,
          summary, expected_outcome, tags_json, bars_json, evaluation_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        for (const s of seeds) {
          stmt.run(
            s.condition_id,
            s.family,
            s.scenario_id,
            s.title,
            s.regime,
            s.direction,
            s.source,
            s.timeframe,
            s.summary,
            s.expected_outcome,
            JSON.stringify(s.tags || []),
            JSON.stringify(s.bars || []),
            JSON.stringify(s.evaluation || {}),
            s.created_at
          );
          count++;
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveMarketConditions", err);
      return 0;
    }
  }

  loadMarketConditions(includeBars = false): MarketConditionSeed[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM market_condition_library ORDER BY family ASC, scenario_id ASC")
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        condition_id: String(r.condition_id),
        family: String(r.family),
        scenario_id: String(r.scenario_id),
        title: String(r.title),
        regime: String(r.regime),
        direction: String(r.direction) as MarketConditionSeed["direction"],
        source: String(r.source) as MarketConditionSeed["source"],
        timeframe: String(r.timeframe) as MarketConditionSeed["timeframe"],
        summary: String(r.summary),
        expected_outcome: String(r.expected_outcome),
        tags: JSON.parse(String(r.tags_json || "[]")),
        bars: includeBars ? JSON.parse(String(r.bars_json || "[]")) : [],
        evaluation: JSON.parse(String(r.evaluation_json || "{}")),
        created_at: String(r.created_at),
      }));
    } catch {
      return [];
    }
  }

  getMarketConditionById(conditionId: string): MarketConditionSeed | null {
    if (!this.db) return null;
    try {
      const r = this.db
        .prepare("SELECT * FROM market_condition_library WHERE condition_id = ?")
        .get(conditionId) as Record<string, unknown> | undefined;
      if (!r) return null;
      return {
        condition_id: String(r.condition_id),
        family: String(r.family),
        scenario_id: String(r.scenario_id),
        title: String(r.title),
        regime: String(r.regime),
        direction: String(r.direction) as MarketConditionSeed["direction"],
        source: String(r.source) as MarketConditionSeed["source"],
        timeframe: String(r.timeframe) as MarketConditionSeed["timeframe"],
        summary: String(r.summary),
        expected_outcome: String(r.expected_outcome),
        tags: JSON.parse(String(r.tags_json || "[]")),
        bars: JSON.parse(String(r.bars_json || "[]")),
        evaluation: JSON.parse(String(r.evaluation_json || "{}")),
        created_at: String(r.created_at),
      };
    } catch {
      return null;
    }
  }

  appendAuditLog(entry: Omit<AuditLogRecord, "audit_id" | "timestamp"> & { timestamp?: string }): void {
    if (!this.db) return;
    try {
      const ts = entry.timestamp || new Date().toISOString();
      const auditId = crypto
        .createHash("sha1")
        .update(`${entry.engine_id}|${entry.action}|${ts}|${entry.detail}`)
        .digest("hex")
        .slice(0, 20);
      this.db
        .prepare(
          `INSERT OR IGNORE INTO audit_logs (
            audit_id, timestamp, engine_id, action, code_version, config_version, detail
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          auditId,
          ts,
          entry.engine_id,
          entry.action,
          entry.code_version,
          entry.config_version,
          entry.detail
        );
      this.db.exec(
        "DELETE FROM audit_logs WHERE rowid NOT IN (SELECT rowid FROM audit_logs ORDER BY rowid DESC LIMIT 2000)"
      );
    } catch (err) {
      this.recordDbError("appendAuditLog", err);
    }
  }

  loadAuditLogs(limit = 100): AuditLogRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM audit_logs ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.reverse().map((r) => ({
        audit_id: String(r.audit_id),
        timestamp: String(r.timestamp),
        engine_id: String(r.engine_id),
        action: String(r.action),
        code_version: String(r.code_version),
        config_version: String(r.config_version),
        detail: String(r.detail),
      }));
    } catch {
      return [];
    }
  }

  compact(): {
    ok: boolean;
    size_before_bytes: number;
    size_after_bytes: number;
    reclaimed_bytes: number;
    integrity: string;
    compacted_at: string;
  } {
    if (!this.db) this.connect();
    if (!this.db) throw new Error("Database unavailable for compaction.");
    const before = fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0;
    try {
      this.db.exec("PRAGMA wal_checkpoint(PASSIVE);");
    } catch {
      // ignore if checkpoint contended
    }
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      this.db.exec("VACUUM;");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/locked|busy/i.test(msg)) throw err;
    }
    try {
      this.db.exec("PRAGMA optimize;");
    } catch {
      // ignore if busy
    }
    const after = fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0;
    const integrity = this.integrityCheck();
    return {
      ok: integrity.ok,
      size_before_bytes: before,
      size_after_bytes: after,
      reclaimed_bytes: Math.max(0, before - after),
      integrity: integrity.result,
      compacted_at: new Date().toISOString(),
    };
  }

  listSchemaMigrations(): Array<{ migration_id: string; description: string; applied_at: string; status: string }> {
    if (!this.db) return [];
    try {
      return this.db
        .prepare("SELECT migration_id, description, applied_at, status FROM schema_migrations ORDER BY applied_at ASC")
        .all() as Array<{ migration_id: string; description: string; applied_at: string; status: string }>;
    } catch {
      return [];
    }
  }

  saveUniverseMembers(
    members: Array<{
      index_id: string;
      nse_symbol: string;
      exchange_token: string | null;
      company_name: string;
      isin: string | null;
      sector: string;
      industry: string;
      index_weight: number | null;
      weight_source: string;
      membership_effective_date: string;
      addition_date: string | null;
      removal_date: string | null;
      instrument_status: string;
      source: string;
      source_timestamp: string;
    }>,
    universeVersion?: string,
    provenanceMeta?: Record<string, unknown>
  ): number {
    if (!this.db || !members.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO instrument_universe_master (
          instrument_key, index_id, nse_symbol, exchange_token, company_name, isin,
          sector, industry, index_weight, weight_source, membership_effective_date,
          addition_date, removal_date, instrument_status, source, source_timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        if (provenanceMeta?.replaceExisting) {
          this.db.prepare("DELETE FROM instrument_universe_master WHERE index_id = ?").run(members[0]?.index_id || "NIFTY_500");
        }
        for (const m of members) {
          stmt.run(
            `${m.index_id}:${m.nse_symbol}`,
            m.index_id,
            m.nse_symbol,
            m.exchange_token,
            m.company_name,
            m.isin,
            m.sector,
            m.industry,
            m.index_weight,
            m.weight_source,
            m.membership_effective_date,
            m.addition_date,
            m.removal_date,
            m.instrument_status,
            m.source,
            m.source_timestamp
          );
          count++;
        }
        if (universeVersion) {
          this.db
            .prepare(
              "INSERT OR REPLACE INTO kv_state (key, value_json, updated_at) VALUES ('nifty500_universe_version', ?, ?)"
            )
            .run(JSON.stringify(universeVersion), new Date().toISOString());
        }
        if (provenanceMeta) {
          this.db
            .prepare(
              "INSERT OR REPLACE INTO kv_state (key, value_json, updated_at) VALUES ('nifty500_universe_meta', ?, ?)"
            )
            .run(JSON.stringify(provenanceMeta), new Date().toISOString());
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveUniverseMembers", err);
      return 0;
    }
  }

  saveMcxContracts(contracts: Array<{
    instrument: string;
    exchange: string;
    symbol: string;
    base_commodity: string;
    token: string | null;
    commodity_category: string;
    expiry: string | null;
    contract_multiplier: number;
    lot_size: number;
    tick_size: number;
    price_unit: string;
    trading_session: string;
    settlement_meta: string | null;
    source: string;
    effective_date: string;
  }>): number {
    if (!this.db || !contracts.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO mcx_contract_master (
          instrument, exchange, symbol, base_commodity, token, commodity_category,
          expiry, contract_multiplier, lot_size, tick_size, price_unit,
          trading_session, settlement_meta, source, effective_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        for (const c of contracts) {
          stmt.run(
            c.instrument,
            c.exchange,
            c.symbol,
            c.base_commodity,
            c.token,
            c.commodity_category,
            c.expiry,
            c.contract_multiplier,
            c.lot_size,
            c.tick_size,
            c.price_unit,
            c.trading_session,
            c.settlement_meta,
            c.source,
            c.effective_date
          );
          count++;
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveMcxContracts", err);
      return 0;
    }
  }

  recordTickRejection(entry: {
    rejection_id: string;
    timestamp: string;
    exchange: string | null;
    symbol_token: string;
    instrument: string | null;
    reason: string;
    classification: string;
    exchange_timestamp_raw: number | string | null;
    local_sequence: number;
  }): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO tick_quality_ledger (
            rejection_id, timestamp, exchange, symbol_token, instrument, reason,
            classification, exchange_timestamp_raw, local_sequence
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.rejection_id,
          entry.timestamp,
          entry.exchange || "UNKNOWN",
          entry.symbol_token,
          entry.instrument,
          entry.reason,
          entry.classification,
          entry.exchange_timestamp_raw == null ? null : String(entry.exchange_timestamp_raw),
          entry.local_sequence
        );
      this.db.exec(
        "DELETE FROM tick_quality_ledger WHERE rowid NOT IN (SELECT rowid FROM tick_quality_ledger ORDER BY rowid DESC LIMIT 2000)"
      );
    } catch (err) {
      this.recordDbError("recordTickRejection", err);
    }
  }

  loadTickRejections(limit = 100): Array<{
    rejection_id: string;
    timestamp: string;
    received_at: string;
    exchange: string;
    symbol_token: string;
    token: string | null;
    instrument: string | null;
    reason: string;
    classification: "INVALID" | "UNKNOWN" | "OUT_OF_ORDER" | "DUPLICATE" | "UNRECOGNIZED";
    exchange_timestamp_raw: number | string | null;
    local_sequence: number;
  }> {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM tick_quality_ledger ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        rejection_id: String(r.rejection_id || ""),
        timestamp: String(r.timestamp || ""),
        received_at: String(r.timestamp || ""),
        exchange: String(r.exchange || "UNKNOWN"),
        symbol_token: String(r.symbol_token || ""),
        token: r.symbol_token ? String(r.symbol_token) : null,
        instrument: r.instrument ? String(r.instrument) : null,
        reason: String(r.reason || ""),
        classification: (String(r.classification || "INVALID").toUpperCase() as
          | "INVALID"
          | "UNKNOWN"
          | "OUT_OF_ORDER"
          | "DUPLICATE"
          | "UNRECOGNIZED"),
        exchange_timestamp_raw: r.exchange_timestamp_raw != null ? String(r.exchange_timestamp_raw) : null,
        local_sequence: Number(r.local_sequence || 0),
      }));
    } catch {
      return [];
    }
  }

  recordRawTickAudit(entry: {
    tick_id: string;
    instrument: string;
    exchange: string;
    token: string;
    event_time: string | null;
    receive_time: string;
    exchange_sequence: string | number | null;
    local_sequence: number;
    method: string;
    quality: string;
    price: number;
    volume: number | null;
    oi: number | null;
  }): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO raw_tick_audit (
            tick_id, instrument, exchange, token, event_time, receive_time,
            exchange_sequence, local_sequence, method, quality, price, volume, oi
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.tick_id,
          entry.instrument,
          entry.exchange,
          entry.token,
          entry.event_time,
          entry.receive_time,
          entry.exchange_sequence == null ? null : String(entry.exchange_sequence),
          entry.local_sequence,
          entry.method,
          entry.quality,
          entry.price,
          entry.volume,
          entry.oi
        );
      this.db.exec(
        "DELETE FROM raw_tick_audit WHERE rowid NOT IN (SELECT rowid FROM raw_tick_audit ORDER BY rowid DESC LIMIT 5000)"
      );
    } catch (err) {
      this.recordDbError("recordRawTickAudit", err);
    }
  }

  saveNifty500MembershipHistory(events: Nifty500MembershipHistoryRecord[]): number {
    if (!this.db || !events.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO nifty500_membership_history (
          event_id, index_id, nse_symbol, action, effective_date, source, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        for (const ev of events) {
          stmt.run(
            ev.event_id,
            ev.index_id,
            ev.nse_symbol,
            ev.action,
            ev.effective_date,
            ev.source,
            ev.recorded_at
          );
          count++;
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveNifty500MembershipHistory", err);
      return 0;
    }
  }

  loadNifty500MembershipHistory(limit = 600): Nifty500MembershipHistoryRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM nifty500_membership_history ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        event_id: String(r.event_id || ""),
        index_id: String(r.index_id || "NIFTY_500"),
        nse_symbol: String(r.nse_symbol || ""),
        action: (String(r.action || "INITIAL").toUpperCase() as Nifty500MembershipHistoryRecord["action"]),
        effective_date: String(r.effective_date || ""),
        source: String(r.source || ""),
        recorded_at: String(r.recorded_at || ""),
      }));
    } catch {
      return [];
    }
  }

  saveSectorIndexWeights(weights: SectorIndexWeightRecord[]): number {
    if (!this.db || !weights.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO sector_index_weights (
          sector, index_id, member_count, total_weight, weight_source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        for (const w of weights) {
          stmt.run(
            w.sector,
            w.index_id,
            w.member_count,
            w.total_weight,
            w.weight_source,
            w.updated_at
          );
          count++;
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveSectorIndexWeights", err);
      return 0;
    }
  }

  loadSectorIndexWeights(): SectorIndexWeightRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM sector_index_weights ORDER BY member_count DESC, sector ASC")
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        sector: String(r.sector || ""),
        index_id: String(r.index_id || "NIFTY_500"),
        member_count: Number(r.member_count || 0),
        total_weight: r.total_weight != null ? Number(r.total_weight) : null,
        weight_source: (String(r.weight_source || "UNKNOWN").toUpperCase() as SectorIndexWeightRecord["weight_source"]),
        updated_at: String(r.updated_at || ""),
      }));
    } catch {
      return [];
    }
  }

  saveCommoditySessionMetadata(sessions: CommoditySessionMetadataRecord[]): number {
    if (!this.db || !sessions.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO commodity_session_metadata (
          commodity, trading_session, morning_open, evening_close, timezone, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        for (const s of sessions) {
          stmt.run(
            s.commodity,
            s.trading_session,
            s.morning_open,
            s.evening_close,
            s.timezone || "Asia/Kolkata",
            s.updated_at
          );
          count++;
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveCommoditySessionMetadata", err);
      return 0;
    }
  }

  loadCommoditySessionMetadata(): CommoditySessionMetadataRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM commodity_session_metadata ORDER BY commodity ASC")
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        commodity: String(r.commodity || ""),
        trading_session: String(r.trading_session || ""),
        morning_open: String(r.morning_open || "09:00"),
        evening_close: String(r.evening_close || "23:30"),
        timezone: String(r.timezone || "Asia/Kolkata"),
        updated_at: String(r.updated_at || ""),
      }));
    } catch {
      return [];
    }
  }

  saveSubscriptionCoverage(summary: SubscriptionCoverageSummary): void {
    if (!this.db) return;
    try {
      const recordedAt = summary.generated_at || new Date().toISOString();
      const snapshotId = `SUB_${recordedAt}_${summary.total_subscribed_tokens}_${summary.unresolved_tokens_count}`;
      const totalRequested = summary.total_subscribed_tokens + summary.unresolved_tokens_count + summary.backfill_queue_depth;
      this.db
        .prepare(
          `INSERT OR REPLACE INTO subscription_coverage (
            snapshot_id, recorded_at, total_requested, subscribed_count, queued_count, missing_count, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          snapshotId,
          recordedAt,
          totalRequested,
          summary.total_subscribed_tokens,
          summary.backfill_queue_depth,
          summary.unresolved_tokens_count,
          JSON.stringify(summary)
        );
      this.db.exec(
        "DELETE FROM subscription_coverage WHERE rowid NOT IN (SELECT rowid FROM subscription_coverage ORDER BY rowid DESC LIMIT 200)"
      );
    } catch (err) {
      this.recordDbError("saveSubscriptionCoverage", err);
    }
  }

  loadLatestSubscriptionCoverage(): SubscriptionCoverageSummary | null {
    if (!this.db) return null;
    try {
      const row = this.db
        .prepare("SELECT payload_json FROM subscription_coverage ORDER BY rowid DESC LIMIT 1")
        .get() as { payload_json?: string } | undefined;
      if (!row?.payload_json) return null;
      return JSON.parse(row.payload_json) as SubscriptionCoverageSummary;
    } catch {
      return null;
    }
  }

  saveCrossAssetSyncAudit(rec: UnderlyingPriceReconciliation): void {
    if (!this.db) return;
    try {
      const evaluatedAt = rec.evaluated_at || new Date().toISOString();
      const syncId = `SYNC_${rec.underlying}_${evaluatedAt}_${rec.basis_classification}`;
      this.db
        .prepare(
          `INSERT OR REPLACE INTO cross_asset_sync_audit (
            sync_id, underlying, evaluated_at, spot_ltp, futures_ltp, skew_seconds, basis, basis_status, source_quality, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          syncId,
          rec.underlying,
          evaluatedAt,
          rec.spot_ltp,
          rec.futures_ltp,
          rec.timestamp_skew_seconds,
          rec.basis,
          `${rec.basis_status}:${rec.basis_classification || rec.reconciliation_status}`,
          `${rec.spot_freshness}/${rec.futures_freshness}`,
          JSON.stringify(rec)
        );
      this.db.exec(
        "DELETE FROM cross_asset_sync_audit WHERE rowid NOT IN (SELECT rowid FROM cross_asset_sync_audit ORDER BY rowid DESC LIMIT 500)"
      );
    } catch (err) {
      this.recordDbError("saveCrossAssetSyncAudit", err);
    }
  }

  loadCrossAssetSyncAudits(limit = 100): CrossAssetSyncAuditRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM cross_asset_sync_audit ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        sync_id: String(r.sync_id || ""),
        underlying: String(r.underlying || ""),
        evaluated_at: String(r.evaluated_at || ""),
        spot_ltp: r.spot_ltp != null ? Number(r.spot_ltp) : null,
        futures_ltp: r.futures_ltp != null ? Number(r.futures_ltp) : null,
        skew_seconds: r.skew_seconds != null ? Number(r.skew_seconds) : null,
        basis: r.basis != null ? Number(r.basis) : null,
        basis_status: String(r.basis_status || ""),
        source_quality: String(r.source_quality || ""),
        payload: r.payload_json ? (JSON.parse(String(r.payload_json)) as Record<string, unknown>) : {},
      }));
    } catch {
      return [];
    }
  }

  saveFeedEntitlementStatuses(items: FeedEntitlementRecord[]): number {
    if (!this.db || !items.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO feed_entitlement_status (
          feed_name, status, source, entitlement_note, updated_at
        ) VALUES (?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        for (const item of items) {
          stmt.run(item.feed_name, item.status, item.source, item.entitlement_note, item.updated_at);
          count++;
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveFeedEntitlementStatuses", err);
      return 0;
    }
  }

  loadFeedEntitlementStatuses(): FeedEntitlementRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM feed_entitlement_status ORDER BY feed_name ASC")
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        feed_name: String(r.feed_name || ""),
        status: (String(r.status || "UNKNOWN").toUpperCase() as FeedEntitlementRecord["status"]),
        source: String(r.source || ""),
        entitlement_note: String(r.entitlement_note || ""),
        updated_at: String(r.updated_at || ""),
      }));
    } catch {
      return [];
    }
  }

  saveEngineExecutionLedger(entries: EngineExecutionLedgerRecord[]): number {
    if (!this.db || !entries.length) return 0;
    const validEntries = entries.filter(
      (e) => e.executed !== false && (e.execution_count > 0 || e.failure_count > 0)
    );
    if (!validEntries.length) return 0;
    try {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO engine_execution_ledger (
          ledger_id, recorded_at, engine_id, asset_universe, execution_state, execution_count, failure_count, error_or_blocker, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      let count = 0;
      try {
        for (const e of validEntries) {
          const payload = {
            instrument_id: e.instrument_id ?? null,
            asset_class: e.asset_class ?? null,
            timeframe: e.timeframe ?? null,
            invocation_id: e.invocation_id ?? e.ledger_id,
            input_event_ids: e.input_event_ids ?? [],
            output_event_ids: e.output_event_ids ?? [],
            start_time: e.start_time ?? e.recorded_at,
            end_time: e.end_time ?? e.recorded_at,
            duration_ms: e.duration_ms ?? null,
            cache_hit: Boolean(e.cache_hit),
            retry_count: e.retry_count ?? 0,
            executed: e.executed ?? (e.execution_count > 0 || e.failure_count > 0),
            dependency_status: e.dependency_status ?? e.execution_state,
            configuration_version: e.configuration_version ?? null,
            code_version: e.code_version ?? null,
          };
          stmt.run(
            e.ledger_id,
            e.recorded_at,
            e.engine_id,
            e.asset_universe,
            e.execution_state,
            e.execution_count,
            e.failure_count,
            e.error_or_blocker || "",
            JSON.stringify(payload)
          );
          count++;
        }
        this.db.exec(
          "DELETE FROM engine_execution_ledger WHERE rowid NOT IN (SELECT rowid FROM engine_execution_ledger ORDER BY rowid DESC LIMIT 1500)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return count;
    } catch (err) {
      this.recordDbError("saveEngineExecutionLedger", err);
      return 0;
    }
  }

  loadEngineExecutionLedger(limit = 200, engineId?: string): EngineExecutionLedgerRecord[] {
    if (!this.db) return [];
    try {
      const rows = (
        engineId
          ? this.db
              .prepare(
                "SELECT * FROM engine_execution_ledger WHERE (execution_count > 0 OR failure_count > 0) AND engine_id = ? ORDER BY rowid DESC LIMIT ?"
              )
              .all(engineId, limit)
          : this.db
              .prepare(
                "SELECT * FROM engine_execution_ledger WHERE execution_count > 0 OR failure_count > 0 ORDER BY rowid DESC LIMIT ?"
              )
              .all(limit)
      ) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        let extra: Record<string, unknown> = {};
        if (typeof r.payload_json === "string" && r.payload_json.trim()) {
          try {
            extra = JSON.parse(r.payload_json) as Record<string, unknown>;
          } catch {
            extra = {};
          }
        }
        const execCnt = Number(r.execution_count || 0);
        return {
          ledger_id: String(r.ledger_id || ""),
          recorded_at: String(r.recorded_at || ""),
          engine_id: String(r.engine_id || ""),
          asset_universe: String(r.asset_universe || "INDEX"),
          execution_state: String(r.execution_state || "UNKNOWN"),
          execution_count: execCnt,
          failure_count: Number(r.failure_count || 0),
          error_or_blocker: String(r.error_or_blocker || ""),
          instrument_id: extra.instrument_id ? String(extra.instrument_id) : undefined,
          asset_class: extra.asset_class ? String(extra.asset_class) : undefined,
          timeframe: extra.timeframe ? String(extra.timeframe) : undefined,
          invocation_id: extra.invocation_id ? String(extra.invocation_id) : undefined,
          input_event_ids: Array.isArray(extra.input_event_ids) ? extra.input_event_ids.map(String) : undefined,
          output_event_ids: Array.isArray(extra.output_event_ids) ? extra.output_event_ids.map(String) : undefined,
          start_time: extra.start_time ? String(extra.start_time) : undefined,
          end_time: extra.end_time ? String(extra.end_time) : undefined,
          duration_ms: typeof extra.duration_ms === "number" ? extra.duration_ms : null,
          cache_hit: Boolean(extra.cache_hit),
          retry_count: typeof extra.retry_count === "number" ? extra.retry_count : 0,
          executed: typeof extra.executed === "boolean" ? extra.executed : execCnt > 0,
          dependency_status: extra.dependency_status ? String(extra.dependency_status) : undefined,
          configuration_version: extra.configuration_version ? String(extra.configuration_version) : undefined,
          code_version: extra.code_version ? String(extra.code_version) : undefined,
        };
      });
    } catch {
      return [];
    }
  }

  recordTelegramRegression(entry: TelegramRegressionRecord): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO telegram_regression_ledger (
            case_id, recorded_at, instrument, expected_status, actual_status, passed, detail
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.case_id,
          entry.recorded_at,
          entry.instrument,
          entry.expected_status,
          entry.actual_status,
          entry.passed ? 1 : 0,
          entry.detail
        );
      this.db.exec(
        "DELETE FROM telegram_regression_ledger WHERE rowid NOT IN (SELECT rowid FROM telegram_regression_ledger ORDER BY rowid DESC LIMIT 500)"
      );
    } catch (err) {
      this.recordDbError("recordTelegramRegression", err);
    }
  }

  loadTelegramRegressionLedger(limit = 100): TelegramRegressionRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM telegram_regression_ledger ORDER BY rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        case_id: String(r.case_id || ""),
        recorded_at: String(r.recorded_at || ""),
        instrument: String(r.instrument || ""),
        expected_status: String(r.expected_status || ""),
        actual_status: String(r.actual_status || ""),
        passed: Number(r.passed || 0) === 1,
        detail: String(r.detail || ""),
      }));
    } catch {
      return [];
    }
  }

  savePsychologyObservations(items: PsychologyEvidence[]): { inserted: number; skipped_duplicates: number } {
    if (!this.db || !items.length) return { inserted: 0, skipped_duplicates: 0 };
    try {
      let inserted = 0;
      let skipped = 0;
      const obsStmt = this.db.prepare(
        `INSERT OR IGNORE INTO psychology_observations (
          evidence_id, engine_id, instrument_id, asset_class, timeframe,
          event_time, observation_time, category, label, direction,
          provenance, quality, state, is_provisional, replay_mode,
          independence_group, invalidation_condition, expiry_condition,
          methodology_version, summary, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const linkStmt = this.db.prepare(
        `INSERT OR IGNORE INTO psychology_evidence_links (
          link_id, evidence_id, related_evidence_id, relation_type, recorded_at
        ) VALUES (?, ?, ?, ?, ?)`
      );
      this.db.exec("BEGIN");
      try {
        const nowIso = new Date().toISOString();
        for (const ev of items) {
          const res = obsStmt.run(
            ev.evidenceId,
            ev.engineId,
            ev.instrumentId,
            ev.assetClass,
            String(ev.timeframe),
            ev.eventTime,
            ev.observationTime,
            ev.category,
            ev.label,
            ev.direction,
            ev.provenance,
            String(ev.quality),
            ev.state,
            ev.isProvisional ? 1 : 0,
            ev.replayMode,
            ev.independenceGroup,
            ev.invalidationCondition,
            ev.expiryCondition,
            ev.methodologyVersion,
            ev.summary,
            JSON.stringify(ev)
          );
          if (Number(res.changes || 0) > 0) inserted++;
          else skipped++;

          for (const supId of ev.supportingEvidenceIds) {
            linkStmt.run(`${ev.evidenceId}:SUP:${supId}`, ev.evidenceId, supId, "SUPPORTING", nowIso);
          }
          for (const conId of ev.contradictingEvidenceIds) {
            linkStmt.run(`${ev.evidenceId}:CON:${conId}`, ev.evidenceId, conId, "CONTRADICTING", nowIso);
          }
        }
        this.db.exec(
          "DELETE FROM psychology_observations WHERE rowid NOT IN (SELECT rowid FROM psychology_observations ORDER BY rowid DESC LIMIT 3000)"
        );
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
      return { inserted, skipped_duplicates: skipped };
    } catch (err) {
      this.recordDbError("savePsychologyObservations", err);
      return { inserted: 0, skipped_duplicates: 0 };
    }
  }

  loadPsychologyObservations(instrumentId?: string, limit = 100): PsychologyEvidence[] {
    if (!this.db) return [];
    try {
      const rows = (
        instrumentId
          ? this.db
              .prepare("SELECT payload_json FROM psychology_observations WHERE instrument_id = ? ORDER BY rowid DESC LIMIT ?")
              .all(instrumentId, limit)
          : this.db
              .prepare("SELECT payload_json FROM psychology_observations ORDER BY rowid DESC LIMIT ?")
              .all(limit)
      ) as Array<{ payload_json?: string }>;
      const out: PsychologyEvidence[] = [];
      for (const r of rows) {
        if (!r.payload_json) continue;
        try {
          out.push(JSON.parse(r.payload_json) as PsychologyEvidence);
        } catch {
          // ignore corrupt row
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  recordPsychologyStateTransition(entry: PsychologyStateTransitionRecord): boolean {
    if (!this.db) return false;
    try {
      const res = this.db
        .prepare(
          `INSERT OR IGNORE INTO psychology_state_history (
            transition_id, evidence_id, engine_id, instrument_id,
            previous_state, next_state, reason, event_time, recorded_at, methodology_version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.transition_id,
          entry.evidence_id,
          entry.engine_id,
          entry.instrument_id,
          entry.previous_state,
          entry.next_state,
          entry.reason,
          entry.event_time,
          entry.recorded_at,
          entry.methodology_version
        );
      return Number(res.changes || 0) > 0;
    } catch (err) {
      this.recordDbError("recordPsychologyStateTransition", err);
      return false;
    }
  }

  loadPsychologyStateHistory(instrumentId?: string, limit = 100): PsychologyStateTransitionRecord[] {
    if (!this.db) return [];
    try {
      const rows = (
        instrumentId
          ? this.db
              .prepare("SELECT * FROM psychology_state_history WHERE instrument_id = ? ORDER BY rowid DESC LIMIT ?")
              .all(instrumentId, limit)
          : this.db
              .prepare("SELECT * FROM psychology_state_history ORDER BY rowid DESC LIMIT ?")
              .all(limit)
      ) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        transition_id: String(r.transition_id || ""),
        evidence_id: String(r.evidence_id || ""),
        engine_id: String(r.engine_id || ""),
        instrument_id: String(r.instrument_id || ""),
        previous_state: r.previous_state != null ? String(r.previous_state) : null,
        next_state: String(r.next_state || ""),
        reason: String(r.reason || ""),
        event_time: String(r.event_time || ""),
        recorded_at: String(r.recorded_at || ""),
        methodology_version: String(r.methodology_version || ""),
      }));
    } catch {
      return [];
    }
  }

  upsertPsychologyMethodVersion(entry: PsychologyMethodVersionRecord): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO psychology_method_versions (
            version_key, engine_id, methodology_version, description, recorded_at
          ) VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          `${entry.engine_id}@${entry.methodology_version}`,
          entry.engine_id,
          entry.methodology_version,
          entry.description,
          entry.recorded_at
        );
    } catch (err) {
      this.recordDbError("upsertPsychologyMethodVersion", err);
    }
  }

  loadPsychologyMethodVersions(): PsychologyMethodVersionRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM psychology_method_versions ORDER BY rowid DESC LIMIT 50")
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        engine_id: String(r.engine_id || ""),
        methodology_version: String(r.methodology_version || ""),
        description: String(r.description || ""),
        recorded_at: String(r.recorded_at || ""),
      }));
    } catch {
      return [];
    }
  }

  savePsychologyReplayResult(entry: PsychologyReplayResultRecord): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO psychology_replay_results (
            replay_id, instrument_id, timeframe, evaluated_at, bars_evaluated,
            baseline_expectancy, psychology_expectancy, false_positive_reduction, verdict, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.replay_id,
          entry.instrument_id,
          entry.timeframe,
          entry.evaluated_at,
          entry.bars_evaluated,
          entry.baseline_expectancy,
          entry.psychology_expectancy,
          entry.false_positive_reduction,
          entry.verdict,
          entry.payload_json
        );
    } catch (err) {
      this.recordDbError("savePsychologyReplayResult", err);
    }
  }

  loadPsychologyReplayResults(instrumentId?: string, limit = 30): PsychologyReplayResultRecord[] {
    if (!this.db) return [];
    try {
      const rows = (
        instrumentId
          ? this.db
              .prepare("SELECT * FROM psychology_replay_results WHERE instrument_id = ? ORDER BY rowid DESC LIMIT ?")
              .all(instrumentId, limit)
          : this.db
              .prepare("SELECT * FROM psychology_replay_results ORDER BY rowid DESC LIMIT ?")
              .all(limit)
      ) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        replay_id: String(r.replay_id || ""),
        instrument_id: String(r.instrument_id || ""),
        timeframe: String(r.timeframe || ""),
        evaluated_at: String(r.evaluated_at || ""),
        bars_evaluated: Number(r.bars_evaluated || 0),
        baseline_expectancy: typeof r.baseline_expectancy === "number" ? r.baseline_expectancy : null,
        psychology_expectancy: typeof r.psychology_expectancy === "number" ? r.psychology_expectancy : null,
        false_positive_reduction: Number(r.false_positive_reduction || 0),
        verdict: String(r.verdict || ""),
        payload_json: String(r.payload_json || "{}"),
      }));
    } catch {
      return [];
    }
  }

  savePsychologyCalibration(row: {
    calibration_id: string;
    engine_id: string;
    label: string;
    regime: string;
    timeframe: string;
    sample_size: number;
    precision_val: number | null;
    recall_val: number | null;
    invalidation_rate: number | null;
    updated_at: string;
  }): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO psychology_calibration (
            calibration_id, engine_id, label, regime, timeframe,
            sample_size, precision_val, recall_val, invalidation_rate, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          row.calibration_id,
          row.engine_id,
          row.label,
          row.regime,
          row.timeframe,
          row.sample_size,
          row.precision_val,
          row.recall_val,
          row.invalidation_rate,
          row.updated_at
        );
    } catch (err) {
      this.recordDbError("savePsychologyCalibration", err);
    }
  }

  saveInstrumentMasterSnapshot(params: {
    versionRecord: InstrumentMasterVersionRecord;
    identities: Array<{ mapKey: string; identity: InstrumentIdentity; capturedAt: string }>;
  }): void {
    if (!this.db) return;
    try {
      const { versionRecord, identities } = params;
      this.db.exec("BEGIN");
      try {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO instrument_master_versions (
              master_version, source_provenance, source_ref, contract_count,
              duplicate_count, rejected_count, created_at, checksum
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            versionRecord.master_version,
            versionRecord.source_provenance,
            versionRecord.source_ref,
            versionRecord.contract_count,
            versionRecord.duplicate_count,
            versionRecord.rejected_count,
            versionRecord.created_at,
            versionRecord.checksum
          );

        const stmt = this.db.prepare(
          `INSERT OR IGNORE INTO instrument_identity_snapshots (
            snapshot_id, master_version, map_key, exchange, segment, asset_class,
            underlying, canonical_instrument, symbol, trading_symbol, token,
            instrument_type, expiry, strike, option_type, tick_size, lot_size,
            source_provenance, captured_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const item of identities) {
          const id = item.identity;
          const canonical = String(id.canonicalInstrument || id.tradingSymbol || id.symbol).toUpperCase();
          const snapshotId = crypto
            .createHash("sha1")
            .update(`${versionRecord.master_version}|${item.mapKey}|${canonical}|${id.token}`)
            .digest("hex")
            .slice(0, 24);
          stmt.run(
            snapshotId,
            versionRecord.master_version,
            item.mapKey,
            id.exchange,
            id.segment,
            id.assetClass,
            id.underlying,
            canonical,
            id.symbol,
            id.tradingSymbol,
            id.token,
            id.instrumentType,
            id.expiry,
            id.strike,
            id.optionType,
            id.tickSize,
            id.lotSize,
            id.sourceProvenance || versionRecord.source_provenance,
            item.capturedAt
          );
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("saveInstrumentMasterSnapshot", err);
    }
  }

  listInstrumentMasterVersions(limit = 50): InstrumentMasterVersionRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM instrument_master_versions ORDER BY created_at DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        master_version: String(r.master_version || ""),
        source_provenance: String(r.source_provenance || ""),
        source_ref: r.source_ref != null ? String(r.source_ref) : null,
        contract_count: Number(r.contract_count || 0),
        duplicate_count: Number(r.duplicate_count || 0),
        rejected_count: Number(r.rejected_count || 0),
        created_at: String(r.created_at || ""),
        checksum: String(r.checksum || ""),
      }));
    } catch {
      return [];
    }
  }

  resolveHistoricalInstrumentIdentity(params: {
    instrument?: string;
    token?: string;
    exchange?: string;
    asOfTimestamp?: string;
    masterVersion?: string;
  }): InstrumentIdentity | null {
    if (!this.db) return null;
    try {
      const clauses: string[] = [];
      const args: Array<string | number> = [];
      if (params.masterVersion) {
        clauses.push("master_version = ?");
        args.push(params.masterVersion);
      }
      if (params.instrument) {
        const up = params.instrument.trim().toUpperCase();
        clauses.push("(canonical_instrument = ? OR symbol = ? OR trading_symbol = ?)");
        args.push(up, up, up);
      }
      if (params.token) {
        clauses.push("token = ?");
        args.push(params.token.trim());
      }
      if (params.exchange) {
        clauses.push("exchange = ?");
        args.push(params.exchange.trim().toUpperCase());
      }
      if (params.asOfTimestamp) {
        clauses.push("captured_at <= ?");
        args.push(params.asOfTimestamp);
      }
      if (!clauses.length) return null;
      const sql = `SELECT * FROM instrument_identity_snapshots WHERE ${clauses.join(" AND ")} ORDER BY captured_at DESC, rowid DESC LIMIT 1`;
      const row = this.db.prepare(sql).get(...args) as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        exchange: String(row.exchange || ""),
        segment: String(row.segment || ""),
        assetClass: String(row.asset_class || "SPOT") as InstrumentIdentity["assetClass"],
        underlying: String(row.underlying || ""),
        symbol: String(row.symbol || ""),
        tradingSymbol: String(row.trading_symbol || ""),
        token: String(row.token || ""),
        instrumentType: String(row.instrument_type || ""),
        expiry: row.expiry != null ? String(row.expiry) : null,
        strike: typeof row.strike === "number" ? row.strike : null,
        optionType:
          row.option_type === "CE" || row.option_type === "PE" ? row.option_type : null,
        tickSize: typeof row.tick_size === "number" ? row.tick_size : null,
        lotSize: typeof row.lot_size === "number" ? row.lot_size : null,
        masterVersion: String(row.master_version || ""),
        canonicalInstrument: String(row.canonical_instrument || ""),
        sourceProvenance: String(row.source_provenance || ""),
      };
    } catch {
      return null;
    }
  }

  // =====================================================================
  // Phase 5: Complete Ledger Access + Retention + Disk Usage + Corruption Recovery
  // =====================================================================

  insertDecisionLedger(record: DecisionLedgerRecord): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO decision_ledger
           (decision_id, underlying, timeframe, verdict, bias, regime, confidence, generated_at, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          record.decision_id,
          record.underlying,
          record.timeframe,
          record.verdict,
          record.bias ?? null,
          record.regime ?? null,
          record.confidence ?? null,
          record.generated_at,
          record.payload_json
        );
    } catch (err) {
      this.recordDbError("insertDecisionLedger", err);
    }
  }

  loadDecisionLedger(limit = 50): DecisionLedgerRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM decision_ledger ORDER BY generated_at DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        decision_id: String(r.decision_id || ""),
        underlying: String(r.underlying || ""),
        timeframe: String(r.timeframe || ""),
        verdict: String(r.verdict || ""),
        bias: r.bias != null ? String(r.bias) : null,
        regime: r.regime != null ? String(r.regime) : null,
        confidence: typeof r.confidence === "number" ? r.confidence : null,
        generated_at: String(r.generated_at || ""),
        payload_json: String(r.payload_json || "{}"),
      }));
    } catch {
      return [];
    }
  }

  insertEvidenceLedger(records: EvidenceLedgerRecord[]): void {
    if (!this.db || !records.length) return;
    try {
      const stmt = this.db.prepare(
        `INSERT OR IGNORE INTO evidence_ledger
         (evidence_id, signal_id, module_id, group_id, direction, status, weight, evaluated_at, detail, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      this.db.exec("BEGIN");
      try {
        for (const r of records) {
          stmt.run(
            r.evidence_id,
            r.signal_id ?? null,
            r.module_id,
            r.group_id,
            r.direction,
            r.status,
            r.weight ?? null,
            r.evaluated_at,
            r.detail ?? null,
            r.payload_json ?? null
          );
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch (err) {
      this.recordDbError("insertEvidenceLedger", err);
    }
  }

  loadEvidenceLedger(limit = 100): EvidenceLedgerRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM evidence_ledger ORDER BY evaluated_at DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        evidence_id: String(r.evidence_id || ""),
        signal_id: r.signal_id != null ? String(r.signal_id) : null,
        module_id: String(r.module_id || ""),
        group_id: String(r.group_id || ""),
        direction: String(r.direction || ""),
        status: String(r.status || ""),
        weight: typeof r.weight === "number" ? r.weight : null,
        evaluated_at: String(r.evaluated_at || ""),
        detail: r.detail != null ? String(r.detail) : null,
        payload_json: r.payload_json != null ? String(r.payload_json) : null,
      }));
    } catch {
      return [];
    }
  }

  insertSignalLedger(record: SignalLedgerRecord): boolean {
    if (!this.db) return false;
    try {
      const res = this.db
        .prepare(
          `INSERT OR IGNORE INTO signal_ledger
           (signal_id, underlying, instrument, asset_class, direction, timeframe, signal_time, methodology_version, state, target_prices_json, stop_loss, risk_points, quantity, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          record.signal_id,
          record.underlying,
          record.instrument,
          record.asset_class,
          record.direction,
          record.timeframe,
          record.signal_time,
          record.methodology_version,
          record.state,
          record.target_prices_json ?? null,
          record.stop_loss ?? null,
          record.risk_points ?? null,
          record.quantity ?? null,
          record.payload_json ?? null
        );
      return Number(res.changes || 0) > 0;
    } catch (err) {
      this.recordDbError("insertSignalLedger", err);
      return false;
    }
  }

  updateSignalLedgerState(signalId: string, nextState: string, payloadPatch?: Record<string, unknown>): void {
    if (!this.db) return;
    try {
      const existing = this.db
        .prepare("SELECT payload_json FROM signal_ledger WHERE signal_id = ?")
        .get(signalId) as { payload_json?: string | null } | undefined;
      let mergedPayload: string | null = existing?.payload_json ?? null;
      if (payloadPatch) {
        let base: Record<string, unknown> = {};
        try {
          if (mergedPayload) base = JSON.parse(mergedPayload) as Record<string, unknown>;
        } catch {
          base = {};
        }
        mergedPayload = JSON.stringify({ ...base, ...payloadPatch });
      }
      this.db
        .prepare("UPDATE signal_ledger SET state = ?, payload_json = ? WHERE signal_id = ?")
        .run(nextState, mergedPayload, signalId);
    } catch (err) {
      this.recordDbError("updateSignalLedgerState", err);
    }
  }

  loadSignalLedger(limit = 100): SignalLedgerRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM signal_ledger ORDER BY signal_time DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        let payload: Record<string, unknown> = {};
        try {
          if (r.payload_json) payload = JSON.parse(String(r.payload_json)) as Record<string, unknown>;
        } catch {
          payload = {};
        }
        let targetsArr: number[] = [];
        try {
          if (r.target_prices_json) targetsArr = JSON.parse(String(r.target_prices_json)) as number[];
        } catch {
          targetsArr = [];
        }
        const dupId = (payload.duplicate_identity || {}) as Record<string, unknown>;
        const planObj = (payload.validated_trade_plan || {}) as Record<string, unknown>;
        const validationObj = (planObj.validation || {}) as Record<string, unknown>;
        return {
          signal_id: String(r.signal_id || ""),
          underlying: String(r.underlying || ""),
          instrument: String(r.instrument || ""),
          asset_class: String(r.asset_class || ""),
          direction: String(r.direction || ""),
          timeframe: String(r.timeframe || ""),
          signal_time: String(r.signal_time || ""),
          methodology_version: String(r.methodology_version || ""),
          state: String(r.state || ""),
          target_prices_json: r.target_prices_json != null ? String(r.target_prices_json) : null,
          stop_loss: typeof r.stop_loss === "number" ? r.stop_loss : null,
          risk_points: typeof r.risk_points === "number" ? r.risk_points : null,
          quantity: typeof r.quantity === "number" ? r.quantity : null,
          payload_json: r.payload_json != null ? String(r.payload_json) : null,
          dedupe_hash: dupId.dedupe_hash ? String(dupId.dedupe_hash) : null,
          lifecycle_stage: String(r.state || "GENERATED"),
          scenario_id: dupId.scenario_id ? String(dupId.scenario_id) : planObj.scenario_id ? String(planObj.scenario_id) : null,
          entry_price: typeof planObj.planned_entry === "number" ? planObj.planned_entry : null,
          target_price: Array.isArray(targetsArr) && typeof targetsArr[0] === "number" ? targetsArr[0] : null,
          math_validated: typeof validationObj.passed === "boolean" ? validationObj.passed : Boolean(r.stop_loss),
        };
      });
    } catch {
      return [];
    }
  }

  insertPaperLedger(record: PaperLedgerRecord): boolean {
    if (!this.db) return false;
    try {
      const res = this.db
        .prepare(
          `INSERT OR IGNORE INTO paper_ledger
           (trade_id, signal_id, instrument, asset_class, direction, entry_time, entry_price, exit_time, exit_price, pnl_points, pnl_amount, outcome, lifecycle_state, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          record.trade_id,
          record.signal_id,
          record.instrument,
          record.asset_class,
          record.direction,
          record.entry_time,
          record.entry_price,
          record.exit_time ?? null,
          record.exit_price ?? null,
          record.pnl_points ?? null,
          record.pnl_amount ?? null,
          record.outcome,
          record.lifecycle_state,
          record.metadata_json ?? null
        );
      return Number(res.changes || 0) > 0;
    } catch (err) {
      this.recordDbError("insertPaperLedger", err);
      return false;
    }
  }

  loadPaperLedger(limit = 100): PaperLedgerRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM paper_ledger ORDER BY entry_time DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        trade_id: String(r.trade_id || ""),
        signal_id: String(r.signal_id || ""),
        instrument: String(r.instrument || ""),
        asset_class: String(r.asset_class || ""),
        direction: String(r.direction || ""),
        entry_time: String(r.entry_time || ""),
        entry_price: Number(r.entry_price || 0),
        exit_time: r.exit_time != null ? String(r.exit_time) : null,
        exit_price: typeof r.exit_price === "number" ? r.exit_price : null,
        pnl_points: typeof r.pnl_points === "number" ? r.pnl_points : null,
        pnl_amount: typeof r.pnl_amount === "number" ? r.pnl_amount : null,
        outcome: String(r.outcome || "PENDING"),
        lifecycle_state: String(r.lifecycle_state || "ACTIVE"),
        metadata_json: r.metadata_json != null ? String(r.metadata_json) : null,
      }));
    } catch {
      return [];
    }
  }

  insertCalibrationStore(record: CalibrationStoreRecord): void {
    if (!this.db) return;
    try {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO calibration_store
           (calibration_id, method_name, sample_size, win_rate, expectancy, sharpe_ratio, calibrated_at, parameters_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          record.calibration_id,
          record.method_name,
          record.sample_size,
          record.win_rate ?? null,
          record.expectancy ?? null,
          record.sharpe_ratio ?? null,
          record.calibrated_at,
          record.parameters_json
        );
    } catch (err) {
      this.recordDbError("insertCalibrationStore", err);
    }
  }

  loadCalibrationStore(limit = 50): CalibrationStoreRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM calibration_store ORDER BY calibrated_at DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        calibration_id: String(r.calibration_id || ""),
        method_name: String(r.method_name || ""),
        sample_size: Number(r.sample_size || 0),
        win_rate: typeof r.win_rate === "number" ? r.win_rate : null,
        expectancy: typeof r.expectancy === "number" ? r.expectancy : null,
        sharpe_ratio: typeof r.sharpe_ratio === "number" ? r.sharpe_ratio : null,
        calibrated_at: String(r.calibrated_at || ""),
        parameters_json: String(r.parameters_json || "{}"),
      }));
    } catch {
      return [];
    }
  }

  getStorageStats(backupDir = path.join(DATA_DIR, "backups")): {
    db_path: string;
    db_bytes: number;
    wal_bytes: number;
    shm_bytes: number;
    total_sqlite_bytes: number;
    backup_files_count: number;
    backup_total_bytes: number;
    integrity: { ok: boolean; result: string; size_bytes: number };
    counts: Record<string, number>;
  } {
    const fileSize = (p: string) => {
      try {
        return fs.existsSync(p) ? fs.statSync(p).size : 0;
      } catch {
        return 0;
      }
    };
    const dbBytes = fileSize(this.dbPath);
    const walBytes = fileSize(`${this.dbPath}-wal`);
    const shmBytes = fileSize(`${this.dbPath}-shm`);
    let backupCount = 0;
    let backupBytes = 0;
    try {
      if (fs.existsSync(backupDir)) {
        for (const f of fs.readdirSync(backupDir)) {
          if (f.endsWith(".sqlite")) {
            backupCount++;
            backupBytes += fileSize(path.join(backupDir, f));
          }
        }
      }
    } catch {
      // ignore
    }
    return {
      db_path: this.dbPath,
      db_bytes: dbBytes,
      wal_bytes: walBytes,
      shm_bytes: shmBytes,
      total_sqlite_bytes: dbBytes + walBytes + shmBytes,
      backup_files_count: backupCount,
      backup_total_bytes: backupBytes,
      integrity: this.integrityCheck(),
      counts: this.ping().counts || {},
    };
  }

  applyRetentionPolicy(opts?: {
    maxRawEvents?: number;
    maxTickAudit?: number;
    maxAuditLogs?: number;
    rawEventsMaxAgeDays?: number;
    auditLogsMaxRows?: number;
  }): {
    applied: boolean;
    deleted_raw_events: number;
    deleted_tick_audit: number;
    deleted_audit_logs: number;
    preserved_immutable_ledgers: true;
  } {
    if (!this.db) {
      return {
        applied: false,
        deleted_raw_events: 0,
        deleted_tick_audit: 0,
        deleted_audit_logs: 0,
        preserved_immutable_ledgers: true,
      };
    }
    const maxRaw = Math.max(500, opts?.maxRawEvents ?? 20_000);
    const maxTick = Math.max(500, opts?.maxTickAudit ?? 25_000);
    const maxAudit = Math.max(100, opts?.maxAuditLogs ?? opts?.auditLogsMaxRows ?? 5_000);
    let delRaw = 0;
    let delTick = 0;
    let delAudit = 0;
    try {
      this.db.exec("BEGIN");
      const r1 = this.db
        .prepare("DELETE FROM raw_events WHERE id NOT IN (SELECT id FROM raw_events ORDER BY id DESC LIMIT ?)")
        .run(maxRaw);
      delRaw = Number(r1.changes || 0);
      const r2 = this.db
        .prepare("DELETE FROM raw_tick_audit WHERE rowid NOT IN (SELECT rowid FROM raw_tick_audit ORDER BY rowid DESC LIMIT ?)")
        .run(maxTick);
      delTick = Number(r2.changes || 0);
      const r3 = this.db
        .prepare("DELETE FROM audit_logs WHERE rowid NOT IN (SELECT rowid FROM audit_logs ORDER BY rowid DESC LIMIT ?)")
        .run(maxAudit);
      delAudit = Number(r3.changes || 0);
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      this.recordDbError("applyRetentionPolicy", err);
    }
    return {
      applied: true,
      deleted_raw_events: delRaw,
      deleted_tick_audit: delTick,
      deleted_audit_logs: delAudit,
      preserved_immutable_ledgers: true,
    };
  }

  recoverFromCorruption(backupDir = path.join(DATA_DIR, "backups")): {
    action: "HEALTHY_NO_RECOVERY_NEEDED" | "RECOVERED_FROM_BACKUP" | "NO_VALID_BACKUP_AVAILABLE";
    integrity_before: string;
    integrity_after: string;
    restored_from: string | null;
  } {
    const pre = this.integrityCheck();
    if (pre.ok) {
      return {
        action: "HEALTHY_NO_RECOVERY_NEEDED",
        integrity_before: pre.result,
        integrity_after: pre.result,
        restored_from: null,
      };
    }
    try {
      if (!fs.existsSync(backupDir)) {
        return {
          action: "NO_VALID_BACKUP_AVAILABLE",
          integrity_before: pre.result,
          integrity_after: pre.result,
          restored_from: null,
        };
      }
      const candidates = fs
        .readdirSync(backupDir)
        .filter((f) => f.endsWith(".sqlite"))
        .sort()
        .reverse();
      for (const file of candidates) {
        const candidatePath = path.join(backupDir, file);
        try {
          const restored = this.restoreBackup(candidatePath, backupDir);
          if (restored.ok) {
            return {
              action: "RECOVERED_FROM_BACKUP",
              integrity_before: pre.result,
              integrity_after: restored.integrity,
              restored_from: restored.restored_from,
            };
          }
        } catch {
          // try next older backup
        }
      }
    } catch (err) {
      this.recordDbError("recoverFromCorruption", err);
    }
    return {
      action: "NO_VALID_BACKUP_AVAILABLE",
      integrity_before: pre.result,
      integrity_after: this.integrityCheck().result,
      restored_from: null,
    };
  }

  // =====================================================================
  // Phase 25: Central AI Supervisor Persistence
  // =====================================================================

  upsertSupervisorIncident(inc: SupervisorIncidentRecord): void {
    if (!this.db) return;
    try {
      const evidencePayload = JSON.stringify({
        resolution_note: inc.resolution_note ?? null,
      });
      this.db
        .prepare(
          `INSERT INTO supervisor_incidents
           (incident_id, agent_name, severity, category, title, root_cause, evidence_json, status, detected_at, resolved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(incident_id) DO UPDATE SET
             status = excluded.status,
             root_cause = excluded.root_cause,
             evidence_json = excluded.evidence_json,
             resolved_at = excluded.resolved_at`
        )
        .run(
          inc.incident_id,
          inc.agent_name,
          inc.severity,
          inc.category,
          inc.title,
          inc.detail,
          evidencePayload,
          inc.status,
          inc.detected_at,
          inc.resolved_at
        );
    } catch (err) {
      this.recordDbError("upsertSupervisorIncident", err);
    }
  }

  loadSupervisorIncidents(limit = 50): SupervisorIncidentRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM supervisor_incidents ORDER BY detected_at DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        let resolutionNote: string | null = null;
        try {
          const parsed = JSON.parse(String(r.evidence_json || "{}")) as Record<string, unknown>;
          if (parsed.resolution_note != null) resolutionNote = String(parsed.resolution_note);
        } catch {
          resolutionNote = null;
        }
        const sev = String(r.severity || "INFO");
        return {
          incident_id: String(r.incident_id || ""),
          detected_at: String(r.detected_at || ""),
          agent_name: String(r.agent_name || ""),
          severity: (sev === "WARNING" ? "WARN" : sev) as SupervisorIncidentRecord["severity"],
          category: String(r.category || ""),
          title: String(r.title || ""),
          detail: String(r.root_cause || ""),
          status: (String(r.status || "OPEN") === "RESOLVED" ? "RESOLVED" : "OPEN") as SupervisorIncidentRecord["status"],
          resolution_note: resolutionNote,
          resolved_at: r.resolved_at != null ? String(r.resolved_at) : null,
        };
      });
    } catch {
      return [];
    }
  }

  upsertSupervisorProposal(prop: SupervisorProposalRecord): void {
    if (!this.db) return;
    try {
      const targetFilesJson = JSON.stringify([prop.target_component]);
      const diffPayload = JSON.stringify({
        proposed_diff_summary: prop.proposed_diff_summary,
        review_note: prop.review_note ?? null,
      });
      this.db
        .prepare(
          `INSERT INTO supervisor_proposals
           (proposal_id, incident_id, agent_name, permission_level, proposal_type, title, rationale, target_files_json, diff_preview, sandbox_test_status, sandbox_test_output, approval_status, created_at, decided_at, decided_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(proposal_id) DO UPDATE SET
             sandbox_test_status = excluded.sandbox_test_status,
             sandbox_test_output = excluded.sandbox_test_output,
             diff_preview = excluded.diff_preview,
             approval_status = excluded.approval_status,
             decided_at = excluded.decided_at,
             decided_by = excluded.decided_by`
        )
        .run(
          prop.proposal_id,
          null,
          prop.agent_name,
          prop.permission_level,
          "CODE_PATCH",
          prop.title,
          prop.rationale,
          targetFilesJson,
          diffPayload,
          prop.sandbox_test_status,
          prop.sandbox_test_output,
          prop.status,
          prop.created_at,
          prop.reviewed_at,
          prop.reviewed_by
        );
    } catch (err) {
      this.recordDbError("upsertSupervisorProposal", err);
    }
  }

  loadSupervisorProposals(limit = 50): SupervisorProposalRecord[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM supervisor_proposals ORDER BY created_at DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        let targetComp = "src/";
        try {
          const files = JSON.parse(String(r.target_files_json || "[]")) as unknown[];
          if (Array.isArray(files) && files[0]) targetComp = String(files[0]);
        } catch {
          targetComp = "src/";
        }
        let diffSummary = String(r.diff_preview || "");
        let reviewNote: string | null = null;
        try {
          const parsed = JSON.parse(diffSummary) as Record<string, unknown>;
          if (typeof parsed.proposed_diff_summary === "string") {
            diffSummary = parsed.proposed_diff_summary;
            reviewNote = parsed.review_note != null ? String(parsed.review_note) : null;
          }
        } catch {
          // keep plain text
        }
        const permRaw = String(r.permission_level || "LEVEL_3_PROPOSE_ONLY");
        const perm: SupervisorPermissionLevel =
          permRaw === "LEVEL_1_READ_ONLY" || permRaw === "LEVEL_2_RESTRICTED_SELF_HEAL"
            ? permRaw
            : "LEVEL_3_PROPOSE_ONLY";
        const appRaw = String(r.approval_status || "PENDING_APPROVAL");
        const appStatus: SupervisorProposalRecord["status"] =
          appRaw === "APPROVED" || appRaw === "REJECTED" ? appRaw : "PENDING_APPROVAL";
        const sbRaw = String(r.sandbox_test_status || "NOT_RUN").toUpperCase();
        const sbStatus: SupervisorProposalRecord["sandbox_test_status"] =
          sbRaw === "PASSED" || sbRaw === "FAILED" || sbRaw === "RUNNING" || sbRaw === "STALE"
            ? sbRaw
            : "NOT_RUN";
        return {
          proposal_id: String(r.proposal_id || ""),
          created_at: String(r.created_at || ""),
          agent_name: String(r.agent_name || ""),
          permission_level: perm,
          title: String(r.title || ""),
          rationale: String(r.rationale || ""),
          target_component: targetComp,
          proposed_diff_summary: diffSummary,
          sandbox_test_status: sbStatus,
          sandbox_test_output: String(r.sandbox_test_output || ""),
          status: appStatus,
          human_approval_required: true,
          reviewed_by: r.decided_by != null ? String(r.decided_by) : null,
          reviewed_at: r.decided_at != null ? String(r.decided_at) : null,
          review_note: reviewNote,
        };
      });
    } catch {
      return [];
    }
  }

  insertSupervisorAudit(entry: SupervisorAuditEntry): void {
    if (!this.db) return;
    try {
      const detailPayload = JSON.stringify({
        result: entry.result,
        detail: entry.detail,
      });
      this.db
        .prepare(
          `INSERT OR IGNORE INTO supervisor_audit_history
           (audit_id, actor, action, permission_level, target_id, detail, recorded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.audit_id,
          entry.actor,
          entry.action,
          entry.permission_level,
          entry.target,
          detailPayload,
          entry.timestamp
        );
    } catch (err) {
      this.recordDbError("insertSupervisorAudit", err);
    }
  }

  loadSupervisorAudit(limit = 60): SupervisorAuditEntry[] {
    if (!this.db) return [];
    try {
      const rows = this.db
        .prepare("SELECT * FROM supervisor_audit_history ORDER BY recorded_at DESC, rowid DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        let resultVal = "SUCCESS";
        let detailText = String(r.detail || "");
        try {
          const parsed = JSON.parse(detailText) as Record<string, unknown>;
          if (typeof parsed.detail === "string") {
            detailText = parsed.detail;
            resultVal = parsed.result ? String(parsed.result) : "SUCCESS";
          }
        } catch {
          // plain string
        }
        const permRaw = String(r.permission_level || "LEVEL_1_READ_ONLY");
        const perm: SupervisorPermissionLevel =
          permRaw === "LEVEL_2_RESTRICTED_SELF_HEAL" || permRaw === "LEVEL_3_PROPOSE_ONLY"
            ? permRaw
            : "LEVEL_1_READ_ONLY";
        return {
          audit_id: String(r.audit_id || ""),
          timestamp: String(r.recorded_at || ""),
          actor: String(r.actor || ""),
          action: String(r.action || ""),
          permission_level: perm,
          target: String(r.target_id || ""),
          result: resultVal,
          detail: detailText,
        };
      });
    } catch {
      return [];
    }
  }

  close(): void {
    if (this.db) {
      try {
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
    }
  }
}

export const db = new ResearchDatabase();
