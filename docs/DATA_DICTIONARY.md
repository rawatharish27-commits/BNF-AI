# Data dictionary
Required CSV fields: timestamp, instrument, asset_class, open, high, low, close.
Optional: receive_time, source, sequence, volume, bid, ask, bid_size, ask_size,
trade_price, trade_size, trade_side, oi, expiry, strike, option_type, iv, delta,
gamma, vega, theta, underlying.

Spot: index price and OHLC only unless source explicitly documents additional legitimate fields.
Futures: contract OHLC and only actually supplied trades/quotes/depth/volume/OI.
Options: each strike/expiry/type is a separate contract identity.
Depth JSON event shape: `{"timestamp":"...","instrument":"...","asset_class":"FUTURES","bids":[{"price":1,"quantity":2}],"asks":[{"price":2,"quantity":3}]}`.
Evidence: OBSERVED means source field; DERIVED means deterministic calculation; PROXY means approximation; HYPOTHESIS means interpretation; UNKNOWN means unavailable.
