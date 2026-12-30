import { DurableObject } from "cloudflare:workers";
import { handle, initSchema, LIMITS, type Sql } from "./core.ts";

interface Env { ROOM: DurableObjectNamespace<Room>; SETUP_SECRET: string }

export class Room extends DurableObject<Env> {
  private sql: Sql;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = (q, ...p) => ctx.storage.sql.exec(q, ...p).toArray();
    initSchema(this.sql);
  }

  async fetch(request: Request): Promise<Response> {
    if (Number(request.headers.get("content-length") ?? 0) > LIMITS.bodyBytes * 2) {
      return new Response(null, { status: 413 });
    }
    const result = await handle(this.sql, this.env.SETUP_SECRET, {
      method: request.method,
      path: new URL(request.url).pathname,
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
    });
    return Response.json(result.json, { status: result.status, headers: { "cache-control": "no-store" } });
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.ROOM.get(env.ROOM.idFromName("sirr")).fetch(request);
  },
};
