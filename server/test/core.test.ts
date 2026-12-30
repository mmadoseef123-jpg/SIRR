import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { handle, initSchema, sha256, signingText, LIMITS, type Sql } from "../src/core.ts";

const SECRET = "s".repeat(40);
const T0 = 1_800_000_000_000;

function db(): Sql {
  const d = new DatabaseSync(":memory:");
  const sql: Sql = (q, ...p) => d.prepare(q).all(...p) as Record<string, unknown>[];
  initSchema(sql);
  return sql;
}

function device() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return { key: privateKey, authKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
}

const post = (sql: Sql, path: string, body: object, now = T0, secret = SECRET) =>
  handle(sql, secret, { method: "POST", path, headers: {}, body: JSON.stringify(body) }, now);

async function signed(slot: number, key: KeyObject, method: string, path: string, body = "", now = T0) {
  const time = String(now);
  const nonce = randomBytes(16).toString("base64url");
  const signature = sign("sha256", Buffer.from(await signingText(method, path, time, nonce, body)), key).toString("base64");
  return { method, path, body, headers: { "x-sirr-slot": String(slot), "x-sirr-time": time, "x-sirr-nonce": nonce, "x-sirr-signature": signature } };
}

async function create(sql: Sql, a = device(), token = "t".repeat(26), now = T0) {
  const res = await post(sql, "/v1/pair/create", { setupSecret: SECRET, authKey: a.authKey, bundle: "A", inviteHash: await sha256(token) }, now);
  return { a, token, res };
}
const join = (sql: Sql, token: string, d = device(), now = T0) =>
  post(sql, "/v1/pair/join", { token, authKey: d.authKey, bundle: "B" }, now);

async function paired() {
  const sql = db();
  const { a, token } = await create(sql);
  const b = device();
  assert.equal((await join(sql, token, b)).status, 201);
  return { sql, a, b };
}

const msgId = "m".repeat(22);
const send = async (sql: Sql, slot: number, key: KeyObject, now = T0) =>
  handle(sql, SECRET, await signed(slot, key, "POST", "/v1/messages", JSON.stringify({ id: msgId, body: "ciphertext" }), now), now);
const inbox = async (sql: Sql, slot: number, key: KeyObject, now = T0) =>
  ((await handle(sql, SECRET, await signed(slot, key, "GET", "/v1/messages", "", now), now)).json as any).messages;

test("wrong setup secret cannot claim the first seat", async () => {
  const sql = db();
  const r = await post(sql, "/v1/pair/create", { setupSecret: "x".repeat(40), authKey: device().authKey, bundle: "A", inviteHash: "0".repeat(64) });
  assert.equal(r.status, 403);
});

test("short server secret is refused", async () => {
  assert.equal((await post(db(), "/v1/pair/join", {}, T0, "short")).status, 500);
});

test("wrong invite code is refused and five failures burn the invite", async () => {
  const sql = db();
  const { token } = await create(sql);
  for (let i = 0; i < LIMITS.inviteAttempts; i++) assert.equal((await join(sql, "wrong")).status, 403);
  assert.equal((await join(sql, token)).status, 403);
});

test("expired invite is refused", async () => {
  const sql = db();
  const { token } = await create(sql);
  assert.equal((await join(sql, token, device(), T0 + LIMITS.inviteTtlMs + 1)).status, 403);
});

test("invite works once and a third device cannot join", async () => {
  const sql = db();
  const { token } = await create(sql);
  const results = await Promise.all([join(sql, token), join(sql, token)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 403]);
  assert.equal((await create(sql)).res.status, 409);
});

test("message is delivered to the peer only, then deleted on ack", async () => {
  const { sql, a, b } = await paired();
  assert.equal((await send(sql, 1, a.key)).status, 201);
  assert.deepEqual(await inbox(sql, 1, a.key), []);
  assert.equal((await inbox(sql, 2, b.key)).length, 1);
  await handle(sql, SECRET, await signed(1, a.key, "POST", "/v1/ack", JSON.stringify({ ids: [msgId] })), T0);
  assert.equal((await inbox(sql, 2, b.key)).length, 1, "sender cannot delete");
  await handle(sql, SECRET, await signed(2, b.key, "POST", "/v1/ack", JSON.stringify({ ids: [msgId] })), T0);
  assert.deepEqual(await inbox(sql, 2, b.key), []);
  await send(sql, 1, a.key);
  assert.deepEqual(await inbox(sql, 2, b.key), [], "old id is not queued again");
});

test("replayed, forged, tampered and stale requests are rejected", async () => {
  const { sql, a, b } = await paired();
  const req = await signed(1, a.key, "GET", "/v1/messages");
  assert.equal((await handle(sql, SECRET, req, T0)).status, 200);
  assert.equal((await handle(sql, SECRET, req, T0)).status, 401);
  assert.equal((await handle(sql, SECRET, await signed(1, b.key, "GET", "/v1/messages"), T0)).status, 401);
  assert.equal((await handle(sql, SECRET, await signed(1, device().key, "GET", "/v1/messages"), T0)).status, 401);
  const tampered = { ...(await signed(1, a.key, "POST", "/v1/messages", "{}")), body: '{"x":1}' };
  assert.equal((await handle(sql, SECRET, tampered, T0)).status, 401);
  assert.equal((await handle(sql, SECRET, await signed(1, a.key, "GET", "/v1/messages"), T0 + LIMITS.clockSkewMs + 1)).status, 401);
});

test("undelivered messages expire after seven days", async () => {
  const { sql, a, b } = await paired();
  await send(sql, 1, a.key);
  const later = T0 + LIMITS.messageTtlMs + 1;
  assert.deepEqual(await inbox(sql, 2, b.key, later), []);
});

test("changing the setup secret wipes the old pair", async () => {
  const { sql, a } = await paired();
  const r = await handle(sql, "n".repeat(40), await signed(1, a.key, "GET", "/v1/messages"), T0);
  assert.equal(r.status, 401);
  assert.equal(sql("SELECT COUNT(*) AS c FROM device")[0].c, 0);
});
