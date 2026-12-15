import json, struct
import pytest
from bnf_agent.smartapi import auth
from bnf_agent.smartapi.market_data import SmartAPIError

ENV = {"ANGEL_API_KEY": "k", "ANGEL_CLIENT_CODE": "A123", "ANGEL_PIN": "1234",
       "ANGEL_TOTP_SECRET": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"}

class Resp:
    def __init__(self, obj): self.raw = json.dumps(obj).encode()
    def read(self): return self.raw

def fake_opener(routes, calls):
    def op(req, timeout=None):
        calls.append((req.full_url, req.get_method(), dict(req.header_items()), req.data))
        for suffix, obj in routes.items():
            if req.full_url.endswith(suffix): return Resp(obj)
        raise AssertionError("unexpected url " + req.full_url)
    return op

@pytest.fixture(autouse=True)
def clean_env(monkeypatch, tmp_path):
    from bnf_agent import local_env

    monkeypatch.setattr(local_env, "CREDENTIALS_FILE", tmp_path / "credentials.env")
    for k in ("ANGEL_JWT_TOKEN", "ANGEL_FEED_TOKEN", "ANGEL_CLIENT_LOCAL_IP",
              "ANGEL_CLIENT_PUBLIC_IP", "ANGEL_MAC_ADDRESS"):
        monkeypatch.delenv(k, raising=False)
    for k, v in ENV.items(): monkeypatch.setenv(k, v)
    monkeypatch.setenv("BNF_SMARTAPI_SESSION", str(tmp_path / "sess.json"))

LOGIN_OK = {"status": True, "message": "SUCCESS", "errorcode": "",
            "data": {"jwtToken": "Bearer JWT1", "refreshToken": "REF1", "feedToken": "FEED1"}}
PROFILE_OK = {"status": True, "message": "SUCCESS", "data": {"clientcode": "A123"}}

def test_totp_rfc6238_vector():
    assert auth.totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", now=59) == "287082"
    assert auth.totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", now=1111111109) == "081804"

def test_bad_totp_secret_rejected():
    with pytest.raises(SmartAPIError): auth.totp("!!!notbase32")

def test_login_strips_bearer_sets_env_and_saves_private_file(tmp_path):
    import os, stat
    calls = []
    s = auth.login(opener=fake_opener({"loginByPassword": LOGIN_OK}, calls))
    assert s["jwt"] == "JWT1" and os.environ["ANGEL_JWT_TOKEN"] == "JWT1"
    assert os.environ["ANGEL_FEED_TOKEN"] == "FEED1"
    body = json.loads(calls[0][3]); assert body["clientcode"] == "A123" and len(body["totp"]) == 6
    assert calls[0][2]["X-privatekey"] == "k"
    f = auth.session_file(); assert f.exists()
    assert stat.S_IMODE(f.stat().st_mode) == 0o600
    # network metadata needed by REST quote is filled
    assert os.environ["ANGEL_CLIENT_LOCAL_IP"] and os.environ["ANGEL_MAC_ADDRESS"]

def test_login_rejected_raises_without_leaking_secrets():
    bad = {"status": False, "message": "Invalid Totp", "errorcode": "AB1050"}
    with pytest.raises(SmartAPIError) as e:
        auth.login(opener=fake_opener({"loginByPassword": bad}, []))
    assert "AB1050" in str(e.value) and "1234" not in str(e.value)

def test_ensure_session_reuses_valid_cached_session():
    auth.login(opener=fake_opener({"loginByPassword": LOGIN_OK}, []))
    import os; os.environ.pop("ANGEL_JWT_TOKEN"); os.environ.pop("ANGEL_FEED_TOKEN")
    calls = []
    r = auth.ensure_session(opener=fake_opener({"getProfile": PROFILE_OK}, calls))
    assert r["source"] == "existing_session" and os.environ["ANGEL_JWT_TOKEN"] == "JWT1"
    assert all("loginByPassword" not in c[0] for c in calls)

def test_ensure_session_relogins_when_profile_rejected():
    import os
    auth.login(opener=fake_opener({"loginByPassword": LOGIN_OK}, []))
    expired = {"status": False, "message": "Invalid Token", "errorcode": "AG8001"}
    relog = dict(LOGIN_OK); relog["data"] = {"jwtToken": "Bearer JWT2", "refreshToken": "REF2", "feedToken": "FEED2"}
    op = fake_opener({"getProfile": expired, "generateTokens": expired, "loginByPassword": relog}, [])
    r = auth.ensure_session(opener=op)
    assert r["source"] == "login" and os.environ["ANGEL_JWT_TOKEN"] == "JWT2"

def test_manual_tokens_only_work_unchanged(monkeypatch):
    for k in ("ANGEL_PIN", "ANGEL_TOTP_SECRET"): monkeypatch.delenv(k)
    monkeypatch.setenv("ANGEL_JWT_TOKEN", "Bearer MANUAL"); monkeypatch.setenv("ANGEL_FEED_TOKEN", "F")
    r = auth.ensure_session(opener=fake_opener({}, []))
    import os; assert r["source"] == "env_tokens" and os.environ["ANGEL_JWT_TOKEN"] == "MANUAL"

def test_no_credentials_gives_clear_error(monkeypatch):
    monkeypatch.delenv("ANGEL_PIN")
    with pytest.raises(SmartAPIError, match="No usable session"):
        auth.ensure_session(opener=fake_opener({}, []))


def test_ensure_session_loads_saved_credentials_env(tmp_path, monkeypatch):
    from bnf_agent import local_env

    credentials = tmp_path / "credentials.env"
    credentials.write_text(
        "ANGEL_API_KEY=local-key\n"
        "ANGEL_CLIENT_CODE=local-client\n"
        "ANGEL_JWT_TOKEN=local-jwt\n"
        "ANGEL_FEED_TOKEN=local-feed\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(local_env, "CREDENTIALS_FILE", credentials)
    monkeypatch.setenv("BNF_SMARTAPI_SESSION", str(tmp_path / "missing-session.json"))
    for key in local_env.ENV_KEYS:
        monkeypatch.delenv(key, raising=False)

    result = auth.ensure_session(opener=fake_opener({}, []))

    import os
    assert result["source"] == "env_tokens"
    assert os.environ["ANGEL_API_KEY"] == "local-key"
    assert os.environ["ANGEL_JWT_TOKEN"] == "local-jwt"


def test_ensure_session_loads_dotenv_when_credentials_env_is_absent(tmp_path, monkeypatch):
    from bnf_agent import local_env

    credentials = tmp_path / "credentials.env"
    dotenv = tmp_path / ".env"
    dotenv.write_text(
        "ANGEL_API_KEY=dotenv-key\n"
        "ANGEL_CLIENT_CODE=dotenv-client\n"
        "ANGEL_JWT_TOKEN=dotenv-jwt\n"
        "ANGEL_FEED_TOKEN=dotenv-feed\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(local_env, "CREDENTIALS_FILE", credentials)
    monkeypatch.setenv("BNF_SMARTAPI_SESSION", str(tmp_path / "missing-session.json"))
    for key in local_env.ENV_KEYS:
        monkeypatch.delenv(key, raising=False)

    result = auth.ensure_session(opener=fake_opener({}, []))

    import os
    assert result["source"] == "env_tokens"
    assert os.environ["ANGEL_API_KEY"] == "dotenv-key"
    assert os.environ["ANGEL_JWT_TOKEN"] == "dotenv-jwt"


class FakeWS:
    def __init__(self, packet): self.sent = []; self.q = [packet]; self.closed = False
    def send(self, m): self.sent.append(m)
    def recv(self):
        if self.q: return self.q.pop(0)
        raise TimeoutError()
    def close(self): self.closed = True

def ltp_packet():
    b = bytearray(51); b[0] = 1; b[1] = 1; b[2:7] = b"99926"
    struct.pack_into("<q", b, 43, 5500000); return bytes(b)

def test_connect_check_end_to_end_with_mocks(tmp_path):
    tok = tmp_path / "t.json"; tok.write_text('[{"exchangeType":1,"tokens":["99926"]}]')
    quote = {"status": True, "data": {"fetched": [{"exchange": "NSE", "symbolToken": "99926",
             "tradingSymbol": "X", "ltp": 55000.0, "depth": {"buy": [], "sell": []}}], "unfetched": []}}
    op = fake_opener({"loginByPassword": LOGIN_OK, "getProfile": PROFILE_OK,
                      "quote/": quote}, [])
    ws = FakeWS(ltp_packet()); seen = {}
    def factory(url, header=None, timeout=None):
        seen["url"] = url; seen["header"] = header; return ws
    rep = auth.connect_check(str(tok), ws_wait=1, opener=op, ws_factory=factory)
    assert rep["ready"] is True
    assert rep["rest_quote"]["received"] == 1
    assert rep["websocket"]["first_packet"]["ltp"] == 55000.0
    assert seen["url"] == "wss://smartapisocket.angelone.in/smart-stream"
    assert "x-feed-token: FEED1" in seen["header"] and "Authorization: JWT1" in seen["header"]
    sub = json.loads(ws.sent[0]); assert sub["action"] == 1 and sub["params"]["mode"] == 1 and ws.closed
    assert "JWT1" not in json.dumps(rep) and "1234" not in json.dumps(rep)

def test_connect_check_reports_auth_failure():
    bad = {"status": False, "message": "Invalid Totp", "errorcode": "AB1050"}
    rep = auth.connect_check(None, opener=fake_opener({"loginByPassword": bad}, []))
    assert rep["ready"] is False and rep["session"]["ok"] is False

def test_blank_network_env_values_are_filled(monkeypatch):
    import os
    for k in ("ANGEL_CLIENT_LOCAL_IP", "ANGEL_CLIENT_PUBLIC_IP", "ANGEL_MAC_ADDRESS"): monkeypatch.setenv(k, "")
    monkeypatch.setenv("ANGEL_JWT_TOKEN", "J"); monkeypatch.setenv("ANGEL_FEED_TOKEN", "F")
    auth.ensure_session(opener=fake_opener({"getProfile": PROFILE_OK}, []))
    assert os.environ["ANGEL_CLIENT_LOCAL_IP"] and os.environ["ANGEL_CLIENT_PUBLIC_IP"] and os.environ["ANGEL_MAC_ADDRESS"]
