import express from "express";
import cors from "cors";
import { pool } from "./db";
// import { handleWebhook } from "./webhookHandler";
import { handleWebhook, fetchAndUpdateGuest } from "./webhookHandler";
import {
  registerWebhook,
  getRegisteredWebhooks,
  sendMessage,
} from "./guestApi";
import { enqueue } from "./queue";

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const WEBHOOK_RECEIVE_URL =
  process.env.WEBHOOK_RECEIVE_URL ||
  "http://host.docker.internal:3000/webhooks";

app.use(cors());
app.use(express.json());

// ── Webhook receiver ──────────────────────────────────────────────────────────

app.post("/webhooks", handleWebhook);

// ── Reservations list ─────────────────────────────────────────────────────────

app.get("/api/reservations", async (req, res) => {
  try {
    const {
      status,
      property_id,
      sort_by = "created_at",
      sort_dir = "desc",
      page = "1",
      limit = "50",
    } = req.query as Record<string, string>;

    const allowedSortCols = new Set([
      "check_in",
      "check_out",
      "created_at",
      "updated_at",
      "total_amount",
      "guest_last_name",
    ]);

    const col = allowedSortCols.has(sort_by) ? sort_by : "created_at";
    const dir = sort_dir.toLowerCase() === "asc" ? "ASC" : "DESC";

    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (status) {
      conditions.push(`status = $${idx++}`);
      values.push(status);
    }
    if (property_id) {
      conditions.push(`property_id = $${idx++}`);
      values.push(property_id);
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const pageNum = Math.max(1, parseInt(page, 10));
    const pageSize = Math.min(200, Math.max(1, parseInt(limit, 10)));
    const offset = (pageNum - 1) * pageSize;

    // Clone values before pushing limit/offset for the count query
    const countValues = [...values];

    values.push(pageSize, offset);

    const [dataResult, countResult] = await Promise.all([
      pool.query(
        `SELECT * FROM reservations ${where} ORDER BY ${col} ${dir} LIMIT $${idx} OFFSET $${idx + 1
        }`,
        values
      ),
      pool.query(
        `SELECT COUNT(*) FROM reservations ${where}`,
        countValues
      ),
    ]);

    res.json({
      data: dataResult.rows,
      total: parseInt(countResult.rows[0].count, 10),
      page: pageNum,
      limit: pageSize,
    });
  } catch (err) {
    console.error("[API] GET /api/reservations error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Send message to single reservation's guest ────────────────────────────────

app.post("/api/reservations/:reservationId/message", async (req, res) => {
  try {
    const { reservationId } = req.params;
    const { message } = req.body as { message?: string };

    if (!message?.trim()) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    const result = await pool.query(
      `SELECT guest_id FROM reservations WHERE reservation_id = $1`,
      [reservationId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: "Reservation not found" });
      return;
    }

    const { guest_id } = result.rows[0] as { guest_id: string };

    // enqueue(`msg:${reservationId}`, async () => {
    const msgJobId = `msg:${reservationId}:${Date.now()}`;
    enqueue(msgJobId, async () => {
      const outcome = await sendMessage(guest_id, message);
      if (outcome.rateLimit) throw new Error("Rate limited sending message");
      if (!outcome.success) throw new Error("sendMessage returned failure");
      console.log(`[API] Message sent to guest ${guest_id} for reservation ${reservationId}`);
    });

    res.json({ queued: true });
  } catch (err) {
    console.error("[API] POST /api/reservations/:id/message error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Broadcast to all matching guests ─────────────────────────────────────────

app.post("/api/broadcast", async (req, res) => {
  try {
    const { message, status, property_id } = req.body as {
      message?: string;
      status?: string;
      property_id?: string;
    };

    if (!message?.trim()) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    const conditions: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (status) {
      conditions.push(`status = $${idx++}`);
      values.push(status);
    }
    if (property_id) {
      conditions.push(`property_id = $${idx++}`);
      values.push(property_id);
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `SELECT DISTINCT guest_id FROM reservations ${where}`,
      values
    );

    const guestIds: string[] = result.rows.map(
      (r: { guest_id: string }) => r.guest_id
    );

    // Use a single broadcastId so the same guest isn't double-queued
    // within the same broadcast, but a new broadcast can still go through
    const broadcastId = Date.now();

    for (const guestId of guestIds) {
      enqueue(`broadcast:${broadcastId}:${guestId}`, async () => {
        const outcome = await sendMessage(guestId, message);
        if (outcome.rateLimit) throw new Error("Rate limited");
        if (!outcome.success) throw new Error("sendMessage failed");
        console.log(`[API] Broadcast message sent to guest ${guestId}`);
      });
    }

    console.log(
      `[API] Broadcast ${broadcastId} queued for ${guestIds.length} guests`
    );
    res.json({ queued: guestIds.length });
  } catch (err) {
    console.error("[API] POST /api/broadcast error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});


async function backfillMissingGuestData(): Promise<void> {
  try {
    const result = await pool.query(
      `SELECT DISTINCT guest_id 
       FROM reservations 
       WHERE guest_first_name IS NULL 
          OR guest_email IS NULL`
    );

    const guestIds: string[] = result.rows.map(
      (r: { guest_id: string }) => r.guest_id
    );

    if (guestIds.length === 0) {
      console.log("[Backfill] All guests already enriched, nothing to do");
      return;
    }

    console.log(`[Backfill] Queuing enrichment for ${guestIds.length} guests`);

    for (const guestId of guestIds) {
      enqueue(`guest:${guestId}`, () => fetchAndUpdateGuest(guestId));
    }
  } catch (err) {
    console.error("[Backfill] Error:", err);
  }
}



// ── Health ────────────────────────────────────────────────────────────────────

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// ── Startup ───────────────────────────────────────────────────────────────────

async function start(): Promise<void> {
  // Wait for DB to be ready
  let dbReady = false;
  for (let i = 0; i < 10; i++) {
    try {
      await pool.query("SELECT 1");
      dbReady = true;
      break;
    } catch {
      console.log(`[Startup] Waiting for DB... (${i + 1}/10)`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  if (!dbReady) {
    console.error("[Startup] Could not connect to DB after 10 attempts. Exiting.");
    process.exit(1);
  }

  app.listen(PORT, async () => {
    console.log(`[Server] Listening on port ${PORT}`);

    // Register webhook on startup
    await ensureWebhookRegistered();
    await backfillMissingGuestData();

    // Heartbeat: re-register every 30s in case health monitor drops us
    setInterval(async () => {
      try {
        const registered = await getRegisteredWebhooks();
        if (!registered.includes(WEBHOOK_RECEIVE_URL)) {
          console.warn("[Webhook] Not in registered list — re-registering...");
          await registerWebhook(WEBHOOK_RECEIVE_URL);
        }
      } catch (err) {
        console.error("[Webhook] Heartbeat check failed:", err);
      }
    }, 10_000);
  });
}

async function ensureWebhookRegistered(): Promise<void> {
  try {
    const registered = await getRegisteredWebhooks();
    if (registered.includes(WEBHOOK_RECEIVE_URL)) {
      console.log(`[Webhook] Already registered: ${WEBHOOK_RECEIVE_URL}`);
      return;
    }
    const ok = await registerWebhook(WEBHOOK_RECEIVE_URL);
    if (ok) {
      console.log(`[Webhook] Registered successfully: ${WEBHOOK_RECEIVE_URL}`);
    } else {
      console.error("[Webhook] Registration failed — check GUEST_API_URL and WEBHOOK_SECRET");
    }
  } catch (err) {
    console.error("[Webhook] Error during registration:", err);
  }
}

start();