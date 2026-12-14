# Open decisions — deliberately not fabricated
Source field map; exact instrument universe; active futures expiry/rollover source;
exchange session/holiday calendar; EQH/EQL tolerance/minimum touches/age;
swing pivot and internal/external structure rules; BOS/CHoCH semantics;
sweep breach/reclaim/expiry semantics; OB origin/mitigation rules; FVG minimum gap;
displacement normalization; auction profile allocation and acceptance/rejection;
trade-side classification source; depth levels and freshness; market impact windows;
OI cadence; basis skew; options universe and Greeks model; cross-market constituent map;
hypothesis contradiction policy; lifecycle timeouts; retention/resource limits;
evaluation horizon and minimum sample size.

All such settings default to null or NOT_CONFIGURED. No fabricated feed, session calendar,
threshold, accuracy or profitability claims.


## User-supplied files now supported by pipeline
- `session_holidays_file`: JSON array of ISO `YYYY-MM-DD` dates. The system does not
  ship or invent exchange holidays.
- `event_calendar_file`: JSON array of objects with `timestamp`, `title`, and `source`.
  Nearby events are attached as calendar metadata; they are not treated as causal signals.
- `classification_labels_file`: JSON array of manually reviewed cases with `family`,
  `source_event_ids`, `observed_at`, and optional `evidence_bundle`. Every event ID
  must exist in the current run. Labels are archival only, not predictions.
