"""Deterministic retrospective candle labels. These are descriptions, not forecasts."""
def classify_historical_bars(bars):
    out=[]
    for i in range(1,len(bars)):
        p,c=bars[i-1],bars[i]
        po,pc=float(p['open']),float(p['close']); o,cx=float(c['open']),float(c['close'])
        ph,pl=float(p['high']),float(p['low']); h,l=float(c['high']),float(c['low'])
        p_up=pc>po; p_down=pc<po; up=cx>o; down=cx<o
        bullish_engulf= p_down and up and o<=pc and cx>=po
        bearish_engulf= p_up and down and o>=pc and cx<=po
        label=None
        if bullish_engulf: label="BULLISH_REVERSAL"
        elif bearish_engulf: label="BEARISH_REVERSAL"
        elif p_up and up and cx>pc: label="BULLISH_CONTINUATION"
        elif p_down and down and cx<pc: label="BEARISH_CONTINUATION"
        if label:
            out.append({"family":label,"bar_time":c.get("bar_start") or c.get("timestamp"),
              "instrument":c.get("instrument"),"source":"OHLC_RULE_CLASSIFIER",
              "rule":"ENGULFING" if "REVERSAL" in label else "TWO_BAR_MOMENTUM",
              "evidence":{"previous_open":po,"previous_close":pc,"open":o,"close":cx,
                          "previous_high":ph,"previous_low":pl,"high":h,"low":l},
              "mode":"RETROSPECTIVE_LABEL_ONLY","forward_prediction":False})
    return out
