import test from "node:test";
import assert from "node:assert/strict";

import {
  createCxrnerAdapter,
  createDataGateway,
  createPersonalAdapter
} from "../src/db/supabase.js";

test("DB Inventory & Isolation: Separate adapters enforce physical isolation and reject shared URL collisions", async () => {
  const collidedEnv = {
    CXRNER_SUPABASE_URL: "https://wjhqtrfsuudiogpwwzgx.supabase.co",
    CXRNER_SUPABASE_SERVICE_ROLE_KEY: "srv_cx_key",
    PERSONAL_SUPABASE_URL: "https://wjhqtrfsuudiogpwwzgx.supabase.co",
    PERSONAL_SUPABASE_SERVICE_ROLE_KEY: "srv_pw_key"
  };

  const pwCollided = createPersonalAdapter(collidedEnv);
  assert.equal(pwCollided.isConfigured(), false);
  assert.equal(pwCollided.isolationViolation, true);
  await assert.rejects(
    () => pwCollided.selectRows("personal_items", {}),
    /PHYSICAL_ISOLATION_VIOLATION/
  );

  // Dead legacy Mini App Supabase URL (zjwlprncjmtbcdlypdwx.supabase.co) is detected and blocked with diagnostic message
  const deadLegacyEnv = {
    CXRNER_SUPABASE_URL: "https://zjwlprncjmtbcdlypdwx.supabase.co",
    CXRNER_SUPABASE_SERVICE_ROLE_KEY: "srv_key"
  };
  const deadCx = createCxrnerAdapter(deadLegacyEnv);
  assert.equal(deadCx.isConfigured(), false);
  const pingDead = await deadCx.ping([]);
  assert.equal(pingDead.configured, false);
  assert.ok(pingDead.error.includes("zjwlprncjmtbcdlypdwx.supabase.co"));
});

test("DB Inventory & Isolation: Stage 1 Audit Mode strictly blocks all writes while allowing isolated Read-Only access", async () => {
  const hits = [];
  const validIsolatedEnv = {
    OWNER_TELEGRAM_ID: "881379104",
    CXRNER_SUPABASE_URL: "https://wjhqtrfsuudiogpwwzgx.supabase.co",
    CXRNER_SUPABASE_SERVICE_ROLE_KEY: "srv_cx_key",
    PERSONAL_SUPABASE_URL: "https://personal-owner-project.supabase.co",
    PERSONAL_SUPABASE_SERVICE_ROLE_KEY: "srv_pw_key",
    __supabaseFetch: async (url, opts) => {
      hits.push({ url: String(url), method: opts?.method || "GET" });
      return new Response(JSON.stringify([{ id: "1", artist_name: "Neimeks" }]), { status: 200 });
    }
  };

  const gatewayOwner = createDataGateway(validIsolatedEnv, { userId: "881379104" });

  // Read-only queries succeed on all discovered CXRNER ecosystem tables (including @moder_cxrner_bot tables)
  const coldRush = await gatewayOwner.cxrner.selectRows("cxrner_cold_rush_submissions", { limit: "5" });
  assert.equal(coldRush.length, 1);

  const personalRows = await gatewayOwner.personal.selectRows("personal_items", { limit: "5" });
  assert.equal(personalRows.length, 1);

  // Verify zero cross-project leakage: hosts hit are physically separate
  assert.ok(hits[0].url.startsWith("https://wjhqtrfsuudiogpwwzgx.supabase.co/"));
  assert.ok(hits[1].url.startsWith("https://personal-owner-project.supabase.co/"));

  // Stage 1 Audit Mode: ALL write operations are blocked before touching the network!
  const beforeLen = hits.length;
  await assert.rejects(
    () => gatewayOwner.cxrner.insertRow("cxrner_forms", { title: "Test" }),
    /WRITE_LOCKED_AUDIT_MODE/
  );
  await assert.rejects(
    () => gatewayOwner.cxrner.updateRows("cxrner_forms", { id: "eq.1" }, { status: "approved" }),
    /WRITE_LOCKED_AUDIT_MODE/
  );
  await assert.rejects(
    () => gatewayOwner.personal.insertRow("personal_items", { id: "1", title: "Task" }),
    /WRITE_LOCKED_AUDIT_MODE/
  );
  assert.equal(hits.length, beforeLen, "Zero write HTTP calls may be sent during Audit Mode");

  // Non-owner cannot access gateway.personal even for reads
  const gatewayMod = createDataGateway(validIsolatedEnv, { userId: "222333444" });
  await assert.rejects(
    () => gatewayMod.personal.selectRows("personal_items", {}),
    /OWNER_ACCESS_REQUIRED/
  );
});
