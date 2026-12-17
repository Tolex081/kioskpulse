-- KioskPulse SQLite schema (node:sqlite). Amounts are shannons (1 CKB = 100000000), energy is milli-Wh.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS kiosk (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  kind                   TEXT NOT NULL,                 -- solar_booth | locker | vending | laundry | ev
  fiber_pubkey           TEXT,                          -- filled from the kiosk fnn's node_info
  tariff_shannons_per_wh INTEGER NOT NULL CHECK (tariff_shannons_per_wh > 0),
  rated_power_w          REAL NOT NULL CHECK (rated_power_w > 0),  -- load the SIMULATED meter draws around
  interval_s             INTEGER NOT NULL CHECK (interval_s > 0),
  max_session_shannons   INTEGER NOT NULL CHECK (max_session_shannons > 0),
  is_demo                INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1))
);

CREATE TABLE IF NOT EXISTS session (
  id               TEXT PRIMARY KEY,                    -- UUID, also bytes 1..17 of every record
  kiosk_id         TEXT NOT NULL REFERENCES kiosk(id),
  customer_pubkey  TEXT NOT NULL,
  channel_id       TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('pending', 'active', 'stopped', 'failed')),
  stop_reason      TEXT,
  cap_shannons     INTEGER NOT NULL,
  started_at       INTEGER NOT NULL,                    -- unix ms
  stopped_at       INTEGER,
  total_mwh        INTEGER NOT NULL DEFAULT 0,          -- settled intervals only
  total_shannons   INTEGER NOT NULL DEFAULT 0,          -- settled intervals only
  stop_token_hash  TEXT                                 -- sha256 of the customer's stop token (Phase 3)
);
CREATE INDEX IF NOT EXISTS session_kiosk_status ON session(kiosk_id, status);

CREATE TABLE IF NOT EXISTS interval_invoice (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id        TEXT NOT NULL REFERENCES session(id),
  seq               INTEGER NOT NULL,
  payment_hash      TEXT NOT NULL UNIQUE,
  invoice_address   TEXT,
  record_hex        TEXT NOT NULL,
  nonce_hex         TEXT NOT NULL,
  preimage_hex      TEXT NOT NULL,
  energy_mwh        INTEGER NOT NULL,
  amount_shannons   INTEGER NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('open', 'received', 'settled', 'cancelled', 'expired')),
  fee_shannons      INTEGER,                            -- routing fee the payer reported
  payer_confirmed   INTEGER CHECK (payer_confirmed IN (0, 1)), -- payer get_payment: Success, same preimage, same record
  created_at        INTEGER NOT NULL,
  settled_at        INTEGER,
  UNIQUE (session_id, seq)
);

CREATE TABLE IF NOT EXISTS event_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id   TEXT REFERENCES session(id),
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS event_log_session ON event_log(session_id, id);
