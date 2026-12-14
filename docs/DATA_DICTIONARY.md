# Data dictionary
Required CSV fields: timestamp, instrument, asset_class, open, high, low, close.
Optional: receive_time, source, sequence, volume, bid, ask, bid_size, ask_size,
trade_price, trade_size, trade_side, oi, expiry, strike, option_type, iv, delta,
gamma, vega, theta, underlying.

Spot: index price and OHLC only unless source explicitly documents additional legitimate fields.
Futures: contract OHLC and only actually supplied trades/quotes/depth/volume/OI.
Options: each strike/expiry/type is a separate contract identity.
The live SmartAPI Spot subscription is LTP mode; Spot has no volume, OI, bid/ask or depth fields.
Depth JSON event shape for derivative subscriptions:
`{"timestamp":"...","instrument":"...","asset_class":"FUTURES|OPTIONS","bids":[{"price":1,"quantity":2}],"asks":[{"price":2,"quantity":3}]}`.
The dashboard's 3-minute live (5-minute historical) momentum is DERIVED from timestamped
observed closes. Option Delta/IV/other Greeks are OBSERVED only when explicitly returned
by Angel One's Option Greeks API; no local model is used.
Evidence: OBSERVED means source field; DERIVED means deterministic calculation; PROXY means approximation; HYPOTHESIS means interpretation; UNKNOWN means unavailable.
