"""Angel One SmartAPI session handling (login / refresh / validate) and live-link check.

Read-only: only the login, token-refresh and profile endpoints are used. No order APIs.

Secrets are read from environment variables only (loaded from credentials.env by the
launcher). They are never printed or logged. The resulting JWT/feed tokens are placed in
the process environment (ANGEL_JWT_TOKEN / ANGEL_FEED_TOKEN) so the existing REST FULL-quote
client and the WebSocket 2.0 collector pick them up unchanged, and are cached in an
owner-only session file so separate processes (dashboard, stream) can reuse one login.

Two ways to authenticate (either works):
  1. Automatic daily login: ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN, ANGEL_TOTP_SECRET
  2. Manual tokens: ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_JWT_TOKEN, ANGEL_FEED_TOKEN
"""
from __future__ import annotations
import base64, hashlib, hmac, json, os, socket, struct, time, urllib.error, urllib.request, uuid
from datetime import datetime, timezone
from pathlib import Path

from bnf_agent.local_env import load_local_env
from bnf_agent.smartapi.market_data import SmartAPIError

BASE = "https://apiconnect.angelone.in"
LOGIN_URL = BASE + "/rest/auth/angelbroking/user/v1/loginByPassword"
REFRESH_URL = BASE + "/rest/auth/angelbroking/jwt/v1/generateTokens"
PROFILE_URL = BASE + "/rest/secure/angelbroking/user/v1/getProfile"

DEFAULT_SESSION_FILE = "data/smartapi_session.json"


# --------------------------------------------------------------------------- helpers
def totp(secret: str, now: float | None = None, step: int = 30, digits: int = 6) -> str:
    """RFC 6238 TOTP (HMAC-SHA1), stdlib only."""
    s = "".join(secret.split()).upper()
    try:
        key = base64.b32decode(s + "=" * (-len(s) % 8))
    except Exception as exc:
        raise SmartAPIError("ANGEL_TOTP_SECRET is not valid base32") from exc
    counter = int((time.time() if now is None else now) // step)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    off = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[off:off + 4])[0] & 0x7FFFFFFF) % (10 ** digits)
    return str(code).zfill(digits)


def strip_bearer(token: str) -> str:
    """Angel returns jwtToken as 'Bearer <jwt>'. The project stores the bare JWT."""
    t = (token or "").strip()
    return t[7:].strip() if t.lower().startswith("bearer ") else t


def _local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("10.255.255.255", 1))  # UDP connect: no packet is sent
            return s.getsockname()[0]
        finally:
            s.close()
    except Exception:
        return "127.0.0.1"


def _mac() -> str:
    n = uuid.getnode()
    return ":".join(f"{(n >> i) & 0xFF:02x}" for i in range(40, -1, -8))


def client_network_metadata() -> dict:
    """Header metadata required by SmartAPI. Uses env values; fills only the missing ones."""
    local = os.environ.get("ANGEL_CLIENT_LOCAL_IP") or _local_ip()
    return {
        "ANGEL_CLIENT_LOCAL_IP": local,
        "ANGEL_CLIENT_PUBLIC_IP": os.environ.get("ANGEL_CLIENT_PUBLIC_IP") or local,
        "ANGEL_MAC_ADDRESS": os.environ.get("ANGEL_MAC_ADDRESS") or _mac(),
    }


def _fill_network_env() -> None:
    for k, v in client_network_metadata().items():
        if not os.environ.get(k):  # credentials.env often exports these as empty strings
            os.environ[k] = v


def _headers(jwt: str | None = None) -> dict:
    meta = client_network_metadata()
    h = {
        "Content-Type": "application/json", "Accept": "application/json",
        "X-UserType": "USER", "X-SourceID": "WEB",
        "X-ClientLocalIP": meta["ANGEL_CLIENT_LOCAL_IP"],
        "X-ClientPublicIP": meta["ANGEL_CLIENT_PUBLIC_IP"],
        "X-MACAddress": meta["ANGEL_MAC_ADDRESS"],
        "X-PrivateKey": _need("ANGEL_API_KEY"),
    }
    if jwt:
        h["Authorization"] = "Bearer " + jwt
    return h


def _need(name: str) -> str:
    v = os.environ.get(name)
    if not v:
        raise SmartAPIError(f"Missing environment variable: {name}")
    return v


def _call(url, body, headers, *, timeout=20, opener=None, method="POST"):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        resp = (opener or urllib.request.urlopen)(req, timeout=timeout)
        obj = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise SmartAPIError(f"SmartAPI HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:300]}") from e
    except Exception as e:
        raise SmartAPIError(f"SmartAPI request failed: {type(e).__name__}: {e}") from e
    if not isinstance(obj, dict) or not obj.get("status"):
        msg = obj.get("message") if isinstance(obj, dict) else "bad response"
        code = obj.get("errorcode") if isinstance(obj, dict) else ""
        raise SmartAPIError(f"SmartAPI rejected request: {msg} ({code})")
    return obj


def session_file() -> Path:
    return Path(os.environ.get("BNF_SMARTAPI_SESSION", DEFAULT_SESSION_FILE))


def _save_session(sess: dict) -> None:
    p = session_file()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(sess, f)
    os.replace(tmp, p)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass


def _load_session() -> dict | None:
    try:
        s = json.loads(session_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(s, dict) or s.get("client_code") != os.environ.get("ANGEL_CLIENT_CODE"):
        return None
    return s


def _apply(jwt: str, feed: str) -> None:
    os.environ["ANGEL_JWT_TOKEN"] = strip_bearer(jwt)
    os.environ["ANGEL_FEED_TOKEN"] = feed
    _fill_network_env()


def _can_login() -> bool:
    return all(os.environ.get(k) for k in
               ("ANGEL_API_KEY", "ANGEL_CLIENT_CODE", "ANGEL_PIN", "ANGEL_TOTP_SECRET"))


# --------------------------------------------------------------------------- REST calls
def login(*, opener=None, timeout=20) -> dict:
    """Password+TOTP login. Returns {'jwt','refresh','feed'}; also exports them to the env."""
    body = {"clientcode": _need("ANGEL_CLIENT_CODE"), "password": _need("ANGEL_PIN"),
            "totp": totp(_need("ANGEL_TOTP_SECRET"))}
    obj = _call(LOGIN_URL, body, _headers(), timeout=timeout, opener=opener)
    d = obj.get("data") or {}
    if not d.get("jwtToken") or not d.get("feedToken"):
        raise SmartAPIError("Login succeeded but jwtToken/feedToken missing in response")
    sess = {"jwt": strip_bearer(d["jwtToken"]), "refresh": d.get("refreshToken"),
            "feed": d["feedToken"], "client_code": os.environ["ANGEL_CLIENT_CODE"],
            "created_at": datetime.now(timezone.utc).isoformat()}
    _apply(sess["jwt"], sess["feed"])
    _save_session(sess)
    return sess


def refresh(refresh_token: str, *, opener=None, timeout=20) -> dict:
    obj = _call(REFRESH_URL, {"refreshToken": refresh_token},
                _headers(_need("ANGEL_JWT_TOKEN")), timeout=timeout, opener=opener)
    d = obj.get("data") or {}
    if not d.get("jwtToken") or not d.get("feedToken"):
        raise SmartAPIError("Token refresh response missing jwtToken/feedToken")
    sess = {"jwt": strip_bearer(d["jwtToken"]), "refresh": d.get("refreshToken") or refresh_token,
            "feed": d["feedToken"], "client_code": os.environ["ANGEL_CLIENT_CODE"],
            "created_at": datetime.now(timezone.utc).isoformat()}
    _apply(sess["jwt"], sess["feed"])
    _save_session(sess)
    return sess


def get_profile(*, opener=None, timeout=20) -> dict:
    """Authenticated REST call; proves the JWT is live. Returns the profile 'data' object."""
    obj = _call(PROFILE_URL, None, _headers(_need("ANGEL_JWT_TOKEN")),
                timeout=timeout, opener=opener, method="GET")
    return obj.get("data") or {}


def _profile_ok(opener=None) -> bool:
    try:
        get_profile(opener=opener)
        return True
    except SmartAPIError:
        return False


def ensure_session(*, force=False, opener=None) -> dict:
    """Make sure the environment holds a working JWT + feed token. Returns a safe summary.

    Order: valid env tokens -> cached session file -> refresh token -> fresh login.
    With only manual tokens (no PIN/TOTP) the env values are used as-is, as before.
    """
    load_local_env()
    _need("ANGEL_API_KEY"); _need("ANGEL_CLIENT_CODE")
    _fill_network_env()
    can_login = _can_login()
    if not force:
        if not (os.environ.get("ANGEL_JWT_TOKEN") and os.environ.get("ANGEL_FEED_TOKEN")):
            s = _load_session()
            if s and s.get("jwt") and s.get("feed"):
                _apply(s["jwt"], s["feed"])
        else:
            os.environ["ANGEL_JWT_TOKEN"] = strip_bearer(os.environ["ANGEL_JWT_TOKEN"])
        have = bool(os.environ.get("ANGEL_JWT_TOKEN") and os.environ.get("ANGEL_FEED_TOKEN"))
        if have and not can_login:
            return {"source": "env_tokens", "validated": False}
        if have and _profile_ok(opener):
            return {"source": "existing_session", "validated": True}
    if not can_login:
        raise SmartAPIError("No usable session: set ANGEL_PIN and ANGEL_TOTP_SECRET in "
                            "credentials.env (or supply fresh ANGEL_JWT_TOKEN/ANGEL_FEED_TOKEN)")
    s = _load_session()
    if s and s.get("refresh") and os.environ.get("ANGEL_JWT_TOKEN") and not force:
        try:
            refresh(s["refresh"], opener=opener)
            return {"source": "refresh_token", "validated": True}
        except SmartAPIError:
            pass
    login(opener=opener)
    return {"source": "login", "validated": True}


# --------------------------------------------------------------------------- live check
def connect_check(tokens_path=None, *, ws_wait=8, opener=None, ws_factory=None) -> dict:
    """End-to-end read-only check: login -> REST profile -> REST FULL quote -> WebSocket.

    Nothing is guessed: quotes/subscription use only the tokens in the supplied JSON file
    (the same file the collector uses). Without it, REST profile + WS handshake are tested.
    Returns a secret-free report; every step is reported separately.
    """
    from bnf_agent.smartapi import market_data, stream
    rep = {"checked_at": datetime.now(timezone.utc).isoformat(),
           "session": None, "rest_profile": None, "rest_quote": None, "websocket": None}
    try:
        rep["session"] = {"ok": True, **ensure_session(opener=opener)}
        prof = get_profile(opener=opener)
        rep["rest_profile"] = {"ok": True, "client_code": prof.get("clientcode") or os.environ["ANGEL_CLIENT_CODE"]}
    except SmartAPIError as exc:
        key = "session" if rep["session"] is None else "rest_profile"
        rep[key] = {"ok": False, "error": str(exc)[:300]}
        rep["ready"] = False
        return rep
    groups = None
    if tokens_path and Path(tokens_path).exists():
        groups = stream.load_tokens(tokens_path)
    if groups:
        names = {v: k for k, v in stream.EXCHANGE_TYPES.items()}
        flat, budget = {}, 50  # REST FULL quote accepts at most 50 tokens per request
        for g in groups:
            take = [str(t) for t in g["tokens"]][:budget]
            budget -= len(take)
            if take:
                flat.setdefault(names[g["exchangeType"]], []).extend(take)
        try:
            q = market_data.fetch_full_quotes(flat, opener=opener)
            rep["rest_quote"] = {"ok": q["received"] > 0, "received": q["received"],
                                 "unfetched": len(q["unfetched"]),
                                 "sample": [{"instrument": r["instrument"], "ltp": r["last_price"]}
                                            for r in q["records"][:3]]}
        except Exception as exc:
            rep["rest_quote"] = {"ok": False, "error": str(exc)[:300]}
    else:
        rep["rest_quote"] = {"ok": None, "note": "no tokens file; quote check skipped"}
    rep["websocket"] = _ws_probe(groups, ws_wait, ws_factory)
    rep["ready"] = bool(rep["rest_profile"]["ok"] and rep["websocket"].get("connected")
                        and rep["rest_quote"].get("ok") is not False)
    return rep


def _ws_probe(groups, wait, ws_factory=None) -> dict:
    from bnf_agent.smartapi import stream
    try:
        if ws_factory is None:
            import websocket
            ws_factory = websocket.create_connection
    except ImportError:
        return {"connected": False, "error": "websocket-client not installed (pip install '.[stream]')"}
    headers = ["Authorization: " + os.environ["ANGEL_JWT_TOKEN"],
               "x-api-key: " + os.environ["ANGEL_API_KEY"],
               "x-client-code: " + os.environ["ANGEL_CLIENT_CODE"],
               "x-feed-token: " + os.environ["ANGEL_FEED_TOKEN"]]
    out = {"connected": False, "subscribed": False, "first_packet": None}
    ws = None
    try:
        ws = ws_factory(stream.WS_URL, header=headers, timeout=max(wait, 1))
        out["connected"] = True
        if groups:
            clean = [{k: v for k, v in g.items() if k != "mode"} for g in groups]
            ws.send(json.dumps({"correlationID": "BNFCHECK01", "action": 1,
                                "params": {"mode": 1, "tokenList": clean}}))
            out["subscribed"] = True
        ws.send("ping")
        deadline = time.time() + wait
        while time.time() < deadline:
            try:
                msg = ws.recv()
            except Exception:
                break
            if isinstance(msg, (bytes, bytearray)):
                try:
                    t = stream.decode_packet(bytes(msg))
                    out["first_packet"] = {"token": t["symbol_token"], "ltp": t["last_price"]}
                except Exception as exc:
                    out["first_packet"] = {"error": str(exc)[:100]}
                break
            if isinstance(msg, str) and msg.lower() != "pong":
                out["server_message"] = stream._safe_message(msg)[:200]
                if "error" in msg.lower():
                    out["connected"] = False
                    break
        if groups and not out["first_packet"]:
            out["note"] = "no tick within wait window (normal outside market hours)"
    except Exception as exc:
        out["connected"] = False
        out["error"] = f"{type(exc).__name__}: {str(exc)[:200]}"
    finally:
        try:
            if ws is not None:
                ws.close()
        except Exception:
            pass
    return out
