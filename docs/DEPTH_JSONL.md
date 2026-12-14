# Displayed-depth JSONL input (v2.2)

Pass `--depth-jsonl path/to/depth.jsonl` with a CSV run. One JSON object per line:

```json
{"timestamp":"2026-12-14T09:15:00+05:30","receive_time":"2026-12-14T09:15:00.120+05:30","instrument":"BANKNIFTY_FUT","asset_class":"FUTURES","source":"licensed-feed-name","sequence":101,"bids":[{"price":54000.0,"quantity":25}],"asks":[{"price":54000.5,"quantity":18}]}
```

Required keys: `timestamp`, `instrument`, `bids`, `asks`. Each level requires positive
`price` and non-negative `quantity`. `source`, `receive_time`, and `sequence` are
recommended for provenance and gap analysis. The program stores raw snapshots and
derives displayed-level additions/removals/quantity deltas between snapshots.
These are changes in displayed book state only; they do not prove executions,
cancellations, spoofing, hidden liquidity, participant identity, or intent.
Do not combine Spot index bars with Futures order-book records.
