from bnf_agent.system_status import build_engine_report

def test_missing_quotes_and_oi_are_not_pass():
    data = {
        "source_coverage": {"primary_records": 1500, "spot_records": 0,
                            "futures_records": 1500, "options_records": 0},
        "coverage": {"FUTURES:BANKNIFTY_FUTURES": {
            "records": 1500, "volume_count": 1500, "bid_count": 0,
            "ask_count": 0, "bid_size_count": 0, "ask_size_count": 0,
            "trade_price_count": 0, "trade_size_count": 0,
            "oi_count": 0, "iv_count": 0}},
        "depth_input_records": 0, "depth_snapshots": [],
        "execution_observations": [], "microstructure": [{"spread": None}],
        "positioning": [{"oi": None}], "options": [],
        "basis": {"status": "NOT_CONFIGURED", "observations": []},
        "config": {"session_calendar": "NOT_CONFIGURED"},
        "quality_issues": [], "parse_errors": [], "bars": [],
        "liquidity": {"status": "NOT_CONFIGURED"},
        "sweep_observations": [], "structure": {"status": "NOT_CONFIGURED"},
        "fvg": {"status": "NOT_CONFIGURED"}, "order_blocks": {"status": "NOT_CONFIGURED"},
        "zones": [], "displacement": [], "auction": {"status": "NOT_CONFIGURED"},
        "market_impact": [], "volatility": [], "session_states": [],
        "participant_hypotheses": [], "evidence_summary": {},
        "classification": {"status": "NOT_CONFIGURED"}, "lifecycle": [],
        "attribution": [], "events": [],
    }
    report = build_engine_report(data)
    statuses = {x["id"]: x["status"] for x in report["engines"]}
    assert statuses["E05"] == "PARTIAL"
    assert statuses["E11"] == "PARTIAL"
    assert statuses["E12"] == "PARTIAL"
    assert statuses["E15"] == "PARTIAL"
    assert statuses["E16"] == "PARTIAL"
    assert statuses["E17"] == "PARTIAL"
    assert statuses["E21"] == "NOT_CONFIGURED"


def test_zero_volume_auction_is_partial_but_positive_volume_is_usable():
    zero_volume = build_engine_report({
        "auction": {
            "status": "OK",
            "profiles": [{"total_volume": 0}],
        },
    })
    zero_status = next(x for x in zero_volume["engines"] if x["id"] == "E10")
    assert zero_status["status"] == "PARTIAL"
    assert "volume is zero" in zero_status["detail"]

    positive_volume = build_engine_report({
        "auction": {
            "status": "OK",
            "profiles": [{"total_volume": 12}],
        },
    })
    positive_status = next(x for x in positive_volume["engines"] if x["id"] == "E10")
    assert positive_status["status"] == "PASS"
