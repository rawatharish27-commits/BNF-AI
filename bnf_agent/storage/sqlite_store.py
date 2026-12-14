"""Append-only SQLite research ledger with per-record integrity hashes."""
import sqlite3,json,hashlib
from pathlib import Path
from datetime import datetime,timezone

SCHEMA='''CREATE TABLE IF NOT EXISTS raw_events(id INTEGER PRIMARY KEY, payload TEXT NOT NULL, sha256 TEXT);
CREATE TABLE IF NOT EXISTS research_events(event_id TEXT PRIMARY KEY, payload TEXT NOT NULL, sha256 TEXT NOT NULL, stored_at TEXT);
CREATE TABLE IF NOT EXISTS lifecycle(id INTEGER PRIMARY KEY,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS config_versions(version TEXT PRIMARY KEY,payload TEXT NOT NULL,sha256 TEXT NOT NULL,stored_at TEXT);
CREATE TABLE IF NOT EXISTS depth_events(id INTEGER PRIMARY KEY,payload TEXT NOT NULL,sha256 TEXT NOT NULL,stored_at TEXT);
'''

class Store:
    def __init__(self,path):
        Path(path).parent.mkdir(parents=True,exist_ok=True); self.db=sqlite3.connect(path)
        self.db.executescript(SCHEMA)
        # Upgrade databases created by earlier releases without deleting user data.
        cols={r[1] for r in self.db.execute("PRAGMA table_info(research_events)")}
        if "stored_at" not in cols: self.db.execute("ALTER TABLE research_events ADD COLUMN stored_at TEXT")
        cols={r[1] for r in self.db.execute("PRAGMA table_info(raw_events)")}
        if "sha256" not in cols: self.db.execute("ALTER TABLE raw_events ADD COLUMN sha256 TEXT")
        self.db.commit()
    @staticmethod
    def _dump(x): return json.dumps(x,sort_keys=True,separators=(",",":"),default=str)
    @staticmethod
    def _hash(payload): return hashlib.sha256(payload.encode()).hexdigest()
    @staticmethod
    def _now(): return datetime.now(timezone.utc).isoformat()
    def append_raw(self,rows):
        # Idempotent ingestion: the same source row is not appended twice on reruns.
        known=set()
        for rowid, payload, digest in self.db.execute("SELECT id,payload,sha256 FROM raw_events"):
            actual = digest or self._hash(payload)
            if digest is None:
                self.db.execute("UPDATE raw_events SET sha256=? WHERE id=?", (actual, rowid))
            known.add(actual)
        for x in rows:
            p=self._dump(x); digest=self._hash(p)
            if digest not in known:
                self.db.execute("INSERT INTO raw_events(payload,sha256) VALUES(?,?)",(p,digest))
                known.add(digest)
        self.db.commit()
    def append_events(self,events):
        now=self._now()
        for e in events:
            p=self._dump(e)
            self.db.execute("INSERT OR IGNORE INTO research_events(event_id,payload,sha256,stored_at) VALUES(?,?,?,?)",(e["event_id"],p,self._hash(p),now))
        self.db.commit()
    def append_lifecycle(self,events):
        # Avoid duplicate lifecycle rows when the same deterministic run is repeated.
        known={r[0] for r in self.db.execute("SELECT payload FROM lifecycle")}
        for x in events:
            p=self._dump(x)
            if p not in known:
                self.db.execute("INSERT INTO lifecycle(payload) VALUES(?)",(p,))
                known.add(p)
        self.db.commit()
    def append_config(self,cfg):
        version=cfg.get("config_hash") or self._hash(self._dump(cfg)); p=self._dump(cfg)
        self.db.execute("INSERT OR IGNORE INTO config_versions(version,payload,sha256,stored_at) VALUES(?,?,?,?)",(version,p,self._hash(p),self._now())); self.db.commit()
    def append_depth(self,events):
        now=self._now()
        known=set()
        for rowid, payload, digest in self.db.execute("SELECT id,payload,sha256 FROM depth_events"):
            actual = digest or self._hash(payload)
            if digest is None:
                self.db.execute("UPDATE depth_events SET sha256=? WHERE id=?", (actual, rowid))
            known.add(actual)
        for e in events:
            p=self._dump(e); digest=self._hash(p)
            if digest not in known:
                self.db.execute("INSERT INTO depth_events(payload,sha256,stored_at) VALUES(?,?,?)",(p,digest,now))
                known.add(digest)
        self.db.commit()
    def get(self,table):
        allowed={"raw_events":"id","research_events":"event_id","lifecycle":"id","depth_events":"id","config_versions":"stored_at"}
        if table not in allowed: raise ValueError("bad table")
        return [json.loads(x[0]) for x in self.db.execute(f"SELECT payload FROM {table} ORDER BY {allowed[table]}")]
    def verify(self):
        results={}
        for table in ("raw_events","research_events","depth_events","config_versions"):
            bad=[]
            for key,payload,digest in self.db.execute(f"SELECT rowid,payload,sha256 FROM {table}"):
                if not digest or self._hash(payload)!=digest: bad.append(key)
            results[table]={"checked":self.db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0],"integrity_errors":bad}
        results["ok"]=all(not v["integrity_errors"] for v in results.values() if isinstance(v,dict))
        return results
    def close(self): self.db.close()
