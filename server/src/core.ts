// Server logic for exactly two devices. It only ever handles opaque ciphertext.
export type Row = Record<string, unknown>;
export type Sql = (query: string, ...params: (string | number)[]) => Row[];

export interface Request_ {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string;
}
export interface Response_ { status: number; json: unknown }

export const LIMITS = {
  inviteTtlMs: 10 * 60_000,
  inviteAttempts: 5,
  clockSkewMs: 5 * 60_000,
  messageTtlMs: 7 * 24 * 3600_000,
  bodyBytes: 64 * 1024,
  queue: 1000,
};

const enc = new TextEncoder();
const reply = (status: number, json: unknown = {}): Response_ => ({ status, json });
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

// Android Keystore emits DER signatures; WebCrypto expects raw r||s.
export function derToRaw(der: Uint8Array): Uint8Array {
  let i = 0;
  const need = (ok: boolean) => { if (!ok) throw new Error("bad signature"); };
  need(der[i++] === 0x30);
  need(der[i++] === der.length - 2);
  const out = new Uint8Array(64);
  for (const offset of [0, 32]) {
    need(der[i++] === 0x02);
    const len = der[i++];
    need(len > 0 && len <= 33 && i + len <= der.length);
    let v = der.subarray(i, i + len);
    i += len;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    need(v.length <= 32);
    out.set(v, offset + 32 - v.length);
  }
  need(i === der.length);
  return out;
}

const importKey = (spki: string) =>
  crypto.subtle.importKey("spki", fromB64(spki), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);

export function initSchema(sql: Sql) {
  sql("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  sql("CREATE TABLE IF NOT EXISTS device (slot INTEGER PRIMARY KEY CHECK (slot IN (1,2)), auth_key TEXT NOT NULL, bundle TEXT NOT NULL)");
  sql("CREATE TABLE IF NOT EXISTS invite (id INTEGER PRIMARY KEY CHECK (id = 1), hash TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL)");
  sql("CREATE TABLE IF NOT EXISTS message (seq INTEGER PRIMARY KEY AUTOINCREMENT, sender INTEGER NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, expires INTEGER NOT NULL)");
  // Remembers ids after delivery so that an old message cannot be queued again.
  sql("CREATE TABLE IF NOT EXISTS seen (sender INTEGER NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY (sender, id))");
  sql("CREATE TABLE IF NOT EXISTS nonce (slot INTEGER NOT NULL, n TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY (slot, n))");
}

export const signingText = async (method: string, path: string, time: string, nonce: string, body: string) =>
  ["sirr-v1", method, path, time, nonce, await sha256(body)].join("\n");

async function authenticate(sql: Sql, req: Request_, now: number): Promise<number | null> {
  const slot = Number(req.headers["x-sirr-slot"]);
  const time = req.headers["x-sirr-time"] ?? "";
  const nonce = req.headers["x-sirr-nonce"] ?? "";
  const signature = req.headers["x-sirr-signature"] ?? "";
  if (!/^\d{1,15}$/.test(time) || Math.abs(now - Number(time)) > LIMITS.clockSkewMs) return null;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return null;
  const device = sql("SELECT auth_key FROM device WHERE slot = ?", slot)[0];
  if (!device) return null;
  try {
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      await importKey(device.auth_key as string),
      derToRaw(fromB64(signature)),
      enc.encode(await signingText(req.method, req.path, time, nonce, req.body)),
    );
    if (!ok) return null;
  } catch {
    return null;
  }
  // No await between check and insert, so a replay cannot slip in.
  if (sql("SELECT 1 FROM nonce WHERE slot = ? AND n = ?", slot, nonce).length) return null;
  sql("INSERT INTO nonce (slot, n, expires) VALUES (?, ?, ?)", slot, nonce, Number(time) + LIMITS.clockSkewMs);
  return slot;
}

export async function handle(sql: Sql, setupSecret: string, req: Request_, now = Date.now()): Promise<Response_> {
  if (!setupSecret || setupSecret.length < 32) return reply(500, { error: "server not configured" });
  if (req.body.length > LIMITS.bodyBytes * 2) return reply(413);

  // A new setup secret wipes the pair (lost phone or reinstall).
  const secretHash = await sha256(setupSecret);
  const stored = sql("SELECT v FROM meta WHERE k = 'setup'")[0]?.v;
  if (stored !== secretHash) {
    for (const t of ["device", "invite", "message", "seen", "nonce"]) sql(`DELETE FROM ${t}`);
    sql("INSERT OR REPLACE INTO meta (k, v) VALUES ('setup', ?)", secretHash);
  }
  for (const t of ["message", "seen", "nonce"]) sql(`DELETE FROM ${t} WHERE expires < ?`, now);

  let data: any = {};
  if (req.body) {
    try { data = JSON.parse(req.body); } catch { return reply(400); }
    if (typeof data !== "object" || data === null) return reply(400);
  }
  const route = `${req.method} ${req.path}`;

  if (route === "POST /v1/pair/create" || route === "POST /v1/pair/join") {
    if (!isText(data.authKey, 500) || !isText(data.bundle, 20_000)) return reply(400);
    try { await importKey(data.authKey); } catch { return reply(400); }
  }

  if (route === "POST /v1/pair/create") {
    if (!isText(data.setupSecret, 200) || (await sha256(data.setupSecret)) !== secretHash) return reply(403);
    if (!/^[0-9a-f]{64}$/.test(data.inviteHash ?? "")) return reply(400);
    if (sql("SELECT 1 FROM device WHERE slot = 2").length) return reply(409, { error: "already paired" });
    sql("INSERT OR REPLACE INTO device (slot, auth_key, bundle) VALUES (1, ?, ?)", data.authKey, data.bundle);
    sql("INSERT OR REPLACE INTO invite (id, hash, expires, attempts) VALUES (1, ?, ?, 0)", data.inviteHash, now + LIMITS.inviteTtlMs);
    return reply(201, { slot: 1 });
  }

  if (route === "POST /v1/pair/join") {
    if (!isText(data.token, 100)) return reply(400);
    const tokenHash = await sha256(data.token);
    // Everything below is synchronous: two joins cannot both succeed.
    const invite = sql("SELECT hash, expires, attempts FROM invite WHERE id = 1")[0];
    if (!invite || (invite.expires as number) < now) return reply(403);
    if (invite.hash !== tokenHash) {
      if ((invite.attempts as number) + 1 >= LIMITS.inviteAttempts) sql("DELETE FROM invite");
      else sql("UPDATE invite SET attempts = attempts + 1 WHERE id = 1");
      return reply(403);
    }
    sql("DELETE FROM invite");
    sql("INSERT INTO device (slot, auth_key, bundle) VALUES (2, ?, ?)", data.authKey, data.bundle);
    return reply(201, { slot: 2, peerBundle: sql("SELECT bundle FROM device WHERE slot = 1")[0].bundle });
  }

  const slot = await authenticate(sql, req, now);
  if (slot === null) return reply(401);
  const peer = slot === 1 ? 2 : 1;

  if (route === "GET /v1/pair/peer") {
    const row = sql("SELECT bundle FROM device WHERE slot = ?", peer)[0];
    return row ? reply(200, { peerBundle: row.bundle }) : reply(404);
  }
  if (route === "POST /v1/messages") {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(data.id ?? "") || !isText(data.body, LIMITS.bodyBytes)) return reply(400);
    if (!sql("SELECT 1 FROM device WHERE slot = ?", peer).length) return reply(409);
    if (sql("SELECT 1 FROM seen WHERE sender = ? AND id = ?", slot, data.id).length) return reply(200, { duplicate: true });
    if ((sql("SELECT COUNT(*) AS c FROM message WHERE sender = ?", slot)[0].c as number) >= LIMITS.queue) return reply(429);
    sql("INSERT INTO seen (sender, id, expires) VALUES (?, ?, ?)", slot, data.id, now + LIMITS.messageTtlMs);
    sql("INSERT INTO message (sender, id, body, expires) VALUES (?, ?, ?, ?)", slot, data.id, data.body, now + LIMITS.messageTtlMs);
    return reply(201);
  }
  if (route === "GET /v1/messages") {
    return reply(200, { messages: sql("SELECT id, body FROM message WHERE sender = ? ORDER BY seq LIMIT 50", peer) });
  }
  if (route === "POST /v1/ack") {
    if (!Array.isArray(data.ids) || data.ids.length > 50) return reply(400);
    // Only the recipient can delete: sender is always the peer here.
    for (const id of data.ids) if (isText(id, 64)) sql("DELETE FROM message WHERE sender = ? AND id = ?", peer, id);
    return reply(200);
  }
  return reply(404);
}
