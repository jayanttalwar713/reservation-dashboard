import { enqueuePriority } from "./queue";
import { Request, Response } from "express";
import { pool } from "./db";
// import { enqueue } from "./queue";
import { getGuest } from "./guestApi";

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "super_secret_key_123";

// ── Types ─────────────────────────────────────────────────────────────────────

interface ReservationPayload {
  id: string;
  event:
  | "reservation.created"
  | "reservation.updated"
  | "reservation.cancelled";
  timestamp: string;
  data: {
    reservationId: string;
    propertyId: string;
    guestId: string;
    status: string;
    checkIn: string;
    checkOut: string;
    numGuests: number;
    totalAmount: number;
    currency: string;
  };
}

// ── Handler ───────────────────────────────────────────────────────────────────

// export async function handleWebhook(
//   req: Request,
//   res: Response
// ): Promise<void> {
//   // 1. Validate secret immediately
//   const secret = req.headers["x-webhook-secret"];
//   if (secret !== WEBHOOK_SECRET) {
//     res.status(401).json({ error: "Unauthorized" });
//     return;
//   }

//   // 2. Respond 200 right away so the health monitor stays happy
//   res.status(200).json({ received: true });

//   // 3. Process asynchronously after response is sent
//   const payload = req.body as ReservationPayload;

//   if (!payload?.data?.reservationId) {
//     console.warn("[Webhook] Received payload missing reservationId, skipping");
//     return;
//   }

//   console.log(`[Webhook] ${payload.event} — ${payload.data.reservationId}`);

//   try {
//     await upsertReservation(payload);
//   } catch (err) {
//     console.error("[Webhook] Failed to upsert reservation:", err);
//     return;
//   }

//   // 4. Enqueue guest enrichment — deduped by guestId
//   // enqueue(`guest:${payload.data.guestId}`, () =>
//   //   fetchAndUpdateGuest(payload.data.guestId)
//   // );
//   enqueuePriority(`guest:${payload.data.guestId}`, () =>
//     fetchAndUpdateGuest(payload.data.guestId)
//   );
// }





function isValidPayload(payload: ReservationPayload): boolean {
  const d = payload?.data;
  return !!(
    d?.reservationId &&
    d?.propertyId &&
    d?.guestId &&
    d?.status &&
    d?.checkIn &&
    d?.checkOut &&
    typeof d?.numGuests === "number" &&
    typeof d?.totalAmount === "number" &&
    d?.currency
  );
}

export async function handleWebhook(
  req: Request,
  res: Response
): Promise<void> {
  const secret = req.headers["x-webhook-secret"];
  if (secret !== WEBHOOK_SECRET) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  res.status(200).json({ received: true });

  const payload = req.body as ReservationPayload;

  // Add this validation
  if (!isValidPayload(payload)) {
    console.warn("[Webhook] Invalid payload received:", JSON.stringify(payload));
    return;
  }

  console.log(`[Webhook] ${payload.event} — ${payload.data.reservationId}`);

  try {
    await upsertReservation(payload);
  } catch (err) {
    console.error("[Webhook] Failed to upsert reservation:", err);
    return;
  }

  enqueuePriority(`guest:${payload.data.guestId}`, () =>
    fetchAndUpdateGuest(payload.data.guestId)
  );
}



// ── DB Upsert ─────────────────────────────────────────────────────────────────



async function upsertReservation(payload: ReservationPayload): Promise<void> {
  const { data } = payload;

  await pool.query(
    `
    INSERT INTO reservations (
      reservation_id, property_id, guest_id, status,
      check_in, check_out, num_guests, total_amount, currency,
      webhook_id, event_timestamp
    ) VALUES (
      $1, $2, $3, $4,
      $5, $6, $7, $8, $9,
      $10, $11
    )
    ON CONFLICT (reservation_id) DO UPDATE SET
      property_id     = EXCLUDED.property_id,
      guest_id        = EXCLUDED.guest_id,
      status          = EXCLUDED.status,
      check_in        = EXCLUDED.check_in,
      check_out       = EXCLUDED.check_out,
      num_guests      = EXCLUDED.num_guests,
      total_amount    = EXCLUDED.total_amount,
      currency        = EXCLUDED.currency,
      webhook_id      = EXCLUDED.webhook_id,
      event_timestamp = EXCLUDED.event_timestamp,
      updated_at      = NOW()
      WHERE EXCLUDED.event_timestamp > reservations.event_timestamp
  OR reservations.event_timestamp IS NULL
    `,
    [
      data.reservationId,
      data.propertyId,
      data.guestId,
      data.status,
      data.checkIn,
      data.checkOut,
      data.numGuests,
      data.totalAmount,
      data.currency,
      payload.id,
      payload.timestamp,
    ]
  );
}

// ── Guest Enrichment ──────────────────────────────────────────────────────────

// async function fetchAndUpdateGuest(guestId: string): Promise<void> {
// export async function fetchAndUpdateGuest(guestId: string): Promise<void> {
//   const result = await getGuest(guestId);

//   if (result.rateLimit) {
//     // Throwing causes the queue to retry with backoff
//     throw new Error(`Rate limited while fetching guest ${guestId}`);
//   }

//   if (result.notFound || !result.guest) {
//     console.warn(`[Webhook] Guest ${guestId} not found or fetch failed, skipping`);
//     return;
//   }

//   const g = result.guest;

//   await pool.query(
//     `
//     UPDATE reservations
//     SET
//       guest_first_name = $1,
//       guest_last_name  = $2,
//       guest_email      = $3,
//       guest_phone      = $4,
//       updated_at       = NOW()
//     WHERE guest_id = $5
//       AND (guest_first_name IS NULL OR guest_email IS NULL)
//     `,
//     [g.firstName, g.lastName, g.email, g.phone, guestId]
//   );

//   console.log(
//     `[Webhook] Enriched guest ${guestId} → ${g.firstName} ${g.lastName} <${g.email}>`
//   );
// }


export async function fetchAndUpdateGuest(guestId: string): Promise<void> {
  // Check DB first — maybe we already have this guest's data
  const existing = await pool.query(
    `SELECT guest_first_name, guest_email 
     FROM reservations 
     WHERE guest_id = $1 
       AND guest_first_name IS NOT NULL 
       AND guest_email IS NOT NULL
     LIMIT 1`,
    [guestId]
  );

  if (existing.rows.length > 0) {
    console.log(`[Webhook] Guest ${guestId} already enriched in DB, skipping API call`);
    return;
  }

  // Not in DB — hit the API
  const result = await getGuest(guestId);

  if (result.rateLimit) {
    throw new Error(`Rate limited while fetching guest ${guestId}`);
  }
  if (result.notFound || !result.guest) {
    console.warn(`[Webhook] Guest ${guestId} not found`);
    return;
  }

  const g = result.guest;

  await pool.query(
    `UPDATE reservations
     SET
       guest_first_name = $1,
       guest_last_name  = $2,
       guest_email      = $3,
       guest_phone      = $4,
       updated_at       = NOW()
     WHERE guest_id = $5
       AND (guest_first_name IS NULL OR guest_email IS NULL)`,
    [g.firstName, g.lastName, g.email, g.phone, guestId]
  );

  console.log(`[Webhook] Enriched guest ${guestId} → ${g.firstName} ${g.lastName}`);
}