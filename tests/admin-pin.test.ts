import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/server/env";
import { resetMemoryRateLimits } from "@/server/rate-limit";
import { login, setupOtpOutbox, testPhone } from "./helpers/auth";
import { body, cookieFrom, freshIp, makeReq } from "./helpers/http";
import { startMigratedDb } from "./helpers/migrated-db";

const PIN = "482915";
let ctx: Awaited<ReturnType<typeof startMigratedDb>>;
let outbox: ReturnType<typeof setupOtpOutbox>;

function setPin(pin: string | undefined) {
  if (pin === undefined) delete process.env.ADMIN_PIN;
  else process.env.ADMIN_PIN = pin;
  resetEnvCache();
}
async function newAdmin() {
  const phone = testPhone();
  await ctx.sql`insert into users (phone_number, is_admin) values (${phone}, true)`;
  return login(outbox, phone);
}
async function stats(cookie: string) {
  const { GET } = await import("@/app/api/admin/stats/route");
  return GET(makeReq("GET", "/api/admin/stats", { cookie }), undefined);
}
async function enter(cookie: string, pin: string) {
  const { POST } = await import("@/app/api/auth/admin-pin/route");
  return POST(makeReq("POST", "/api/auth/admin-pin", { cookie, body: { pin }, ip: freshIp() }), undefined);
}

beforeAll(async () => {
  outbox = setupOtpOutbox();
  ctx = await startMigratedDb();
});
afterAll(async () => {
  setPin(undefined);
  await ctx?.cleanup();
});
beforeEach(() => {
  resetMemoryRateLimits();
  setPin(PIN);
});

describe("admin PIN", () => {
  it("is not asked while ADMIN_PIN is not set", async () => {
    setPin(undefined);
    expect((await stats((await newAdmin()).cookie)).status).toBe(200);
  });

  it("keeps admin closed until the right PIN is entered", async () => {
    const a = await newAdmin();
    expect(a.user).toMatchObject({ is_admin: false, needs_admin_pin: true });
    const before = await stats(a.cookie);
    expect(before.status).toBe(403);
    expect((await body(before)).code).toBe("admin_pin_required");
    expect((await enter(a.cookie, "000000")).status).toBe(400);

    const ok = await enter(a.cookie, PIN);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(ok.headers.get("set-cookie")).not.toContain(PIN);
    expect((await stats(`${a.cookie}; ${cookieFrom(ok, "nck_pin")}`)).status).toBe(200);
  });

  it("fits only one login and one PIN", async () => {
    const a = await newAdmin();
    const b = await newAdmin();
    const proof = cookieFrom(await enter(a.cookie, PIN), "nck_pin");
    expect((await stats(`${b.cookie}; ${proof}`)).status).toBe(403);
    setPin("999999");
    expect((await stats(`${a.cookie}; ${proof}`)).status).toBe(403);
  });

  it("locks after 5 wrong PINs, even when guessed at the same time", async () => {
    const a = await newAdmin();
    const tries = await Promise.all(Array.from({ length: 7 }, (_, i) => enter(a.cookie, `10000${i}`)));
    expect(tries.map((r) => r.status).sort()).toEqual([400, 400, 400, 400, 400, 429, 429]);
    expect((await enter(a.cookie, PIN)).status).toBe(429);
  });

  it("is useless to customers and visitors", async () => {
    expect((await enter((await login(outbox)).cookie, PIN)).status).toBe(403);
    expect((await enter("", PIN)).status).toBe(401);
  });

  it("a badly typed setting closes only the admin area", async () => {
    setPin("1234");
    const a = await newAdmin();
    expect((await enter(a.cookie, "123456")).status).toBe(503);
    const { GET } = await import("@/app/api/products/route");
    expect((await GET(makeReq("GET", "/api/products"), undefined)).status).toBe(200);
  });
});
