import React, { useEffect, useState, useCallback, useRef } from "react";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Reservation {
  id: number;
  reservation_id: string;
  property_id: string;
  guest_id: string;
  status: string;
  check_in: string;
  check_out: string;
  num_guests: number;
  total_amount: string;
  currency: string;
  guest_first_name: string | null;
  guest_last_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  created_at: string;
  updated_at: string;
}

interface ApiResponse {
  data: Reservation[];
  total: number;
  page: number;
  limit: number;
}

type SortField =
  | "check_in"
  | "check_out"
  | "created_at"
  | "total_amount"
  | "guest_last_name";

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmt(date: string) {
  return new Date(date).toLocaleDateString();
}

function statusColor(status: string): string {
  switch (status) {
    case "confirmed":
      return "#16a34a";
    case "modified":
      return "#d97706";
    case "cancelled":
      return "#dc2626";
    default:
      return "#6b7280";
  }
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function ReservationsTable() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 20;

  const [filterStatus, setFilterStatus] = useState("");
  const [filterProperty, setFilterProperty] = useState("");
  const [sortBy, setSortBy] = useState<SortField>("created_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Broadcast state
  const [broadcastMsg, setBroadcastMsg] = useState("");
  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState<string | null>(null);

  // Per-row message state
  const [msgInputs, setMsgInputs] = useState<Record<string, string>>({});
  const [msgSending, setMsgSending] = useState<Record<string, boolean>>({});
  const [msgResult, setMsgResult] = useState<Record<string, string>>({});

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Fetch ───────────────────────────────────────────────────────────────────

  const fetchReservations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      if (filterStatus) params.set("status", filterStatus);
      if (filterProperty) params.set("property_id", filterProperty);

      const res = await fetch(`/api/reservations?${params}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: ApiResponse = await res.json();
      setReservations(json.data);
      setTotal(json.total);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [page, sortBy, sortDir, filterStatus, filterProperty]);

  useEffect(() => {
    fetchReservations();
  }, [fetchReservations]);

  // Poll every 5s to pick up webhook-driven updates
  useEffect(() => {
    pollRef.current = setInterval(fetchReservations, 5000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [fetchReservations]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [filterStatus, filterProperty, sortBy, sortDir]);

  // ── Sort toggle ─────────────────────────────────────────────────────────────

  function toggleSort(field: SortField) {
    if (sortBy === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(field);
      setSortDir("asc");
    }
  }

  function sortIndicator(field: SortField) {
    if (sortBy !== field) return " ↕";
    return sortDir === "asc" ? " ↑" : " ↓";
  }

  // ── Per-row message ─────────────────────────────────────────────────────────

  async function sendRowMessage(reservationId: string) {
    const msg = msgInputs[reservationId]?.trim();
    if (!msg) return;

    setMsgSending((s) => ({ ...s, [reservationId]: true }));
    setMsgResult((s) => ({ ...s, [reservationId]: "" }));

    try {
      const res = await fetch(`/api/reservations/${reservationId}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: msg }),
      });
      const json = await res.json();
      if (res.ok) {
        setMsgResult((s) => ({ ...s, [reservationId]: "✓ Queued" }));
        setMsgInputs((s) => ({ ...s, [reservationId]: "" }));
      } else {
        setMsgResult((s) => ({ ...s, [reservationId]: `Error: ${json.error}` }));
      }
    } catch {
      setMsgResult((s) => ({ ...s, [reservationId]: "Network error" }));
    } finally {
      setMsgSending((s) => ({ ...s, [reservationId]: false }));
    }
  }

  // ── Broadcast ───────────────────────────────────────────────────────────────

  async function broadcast() {
    if (!broadcastMsg.trim()) return;
    setBroadcasting(true);
    setBroadcastResult(null);

    try {
      const body: Record<string, string> = { message: broadcastMsg };
      if (filterStatus) body.status = filterStatus;
      if (filterProperty) body.property_id = filterProperty;

      const res = await fetch("/api/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (res.ok) {
        setBroadcastResult(`✓ Queued for ${json.queued} guests`);
        setBroadcastMsg("");
      } else {
        setBroadcastResult(`Error: ${json.error}`);
      }
    } catch {
      setBroadcastResult("Network error");
    } finally {
      setBroadcasting(false);
    }
  }

  // ── Pagination ──────────────────────────────────────────────────────────────

  const totalPages = Math.max(1, Math.ceil(total / limit));

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div>
      {/* ── Filters ── */}
      <div style={{ display: "flex", gap: "1rem", marginBottom: "1rem", flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "0.85rem" }}>
          Status
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            style={selectStyle}
          >
            <option value="">All</option>
            <option value="confirmed">Confirmed</option>
            <option value="modified">Modified</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>

        <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "0.85rem" }}>
          Property ID
          <input
            type="text"
            value={filterProperty}
            onChange={(e) => setFilterProperty(e.target.value)}
            placeholder="e.g. prop_123"
            style={inputStyle}
          />
        </label>

        <button
          onClick={fetchReservations}
          style={{ ...btnStyle, alignSelf: "flex-end" }}
        >
          Refresh
        </button>
      </div>

      {/* ── Broadcast ── */}
      <div
        style={{
          display: "flex",
          gap: "0.75rem",
          marginBottom: "1.5rem",
          padding: "1rem",
          background: "#f8fafc",
          borderRadius: "8px",
          border: "1px solid #e2e8f0",
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <span style={{ fontWeight: 600, fontSize: "0.9rem" }}>
          📣 Broadcast
          {(filterStatus || filterProperty) && (
            <span style={{ fontWeight: 400, color: "#6b7280", marginLeft: "0.5rem" }}>
              (filtered: {[filterStatus, filterProperty].filter(Boolean).join(", ")})
            </span>
          )}
        </span>
        <input
          type="text"
          value={broadcastMsg}
          onChange={(e) => setBroadcastMsg(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && broadcast()}
          placeholder="Message to all matching guests..."
          style={{ ...inputStyle, width: "340px" }}
        />
        <button
          onClick={broadcast}
          disabled={broadcasting || !broadcastMsg.trim()}
          style={btnStyle}
        >
          {broadcasting ? "Sending..." : "Send to All"}
        </button>
        {broadcastResult && (
          <span style={{ color: broadcastResult.startsWith("✓") ? "#16a34a" : "#dc2626", fontSize: "0.875rem" }}>
            {broadcastResult}
          </span>
        )}
      </div>

      {/* ── Stats ── */}
      <div style={{ fontSize: "0.85rem", color: "#6b7280", marginBottom: "0.5rem" }}>
        {loading ? "Loading..." : `${total} reservation${total !== 1 ? "s" : ""} total`}
        {error && <span style={{ color: "#dc2626", marginLeft: "1rem" }}>Error: {error}</span>}
      </div>

      {/* ── Table ── */}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.875rem" }}>
          <thead>
            <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
              <Th>Reservation ID</Th>
              <Th>Property</Th>
              <Th sortable onClick={() => toggleSort("guest_last_name")}>
                Guest{sortIndicator("guest_last_name")}
              </Th>
              <Th>Contact</Th>
              <Th>
                <span
                  style={{ cursor: "pointer" }}
                  onClick={() => toggleSort("check_in")}
                >
                  Check-in{sortIndicator("check_in")}
                </span>
              </Th>
              <Th>
                <span style={{ cursor: "pointer" }} onClick={() => toggleSort("check_out")}>
                  Check-out{sortIndicator("check_out")}
                </span>
              </Th>
              <Th>Guests</Th>
              <Th>
                <span style={{ cursor: "pointer" }} onClick={() => toggleSort("total_amount")}>
                  Amount{sortIndicator("total_amount")}
                </span>
              </Th>
              <Th>Status</Th>
              <Th>
                <span style={{ cursor: "pointer" }} onClick={() => toggleSort("created_at")}>
                  Created{sortIndicator("created_at")}
                </span>
              </Th>
              <Th>Message</Th>
            </tr>
          </thead>
          <tbody>
            {reservations.length === 0 && !loading && (
              <tr>
                <td colSpan={11} style={{ padding: "2rem", textAlign: "center", color: "#9ca3af" }}>
                  No reservations yet. Waiting for webhooks...
                </td>
              </tr>
            )}
            {reservations.map((r) => (
              <tr
                key={r.reservation_id}
                style={{ borderBottom: "1px solid #e5e7eb" }}
                onMouseEnter={(e) =>
                  ((e.currentTarget as HTMLTableRowElement).style.background = "#f8fafc")
                }
                onMouseLeave={(e) =>
                  ((e.currentTarget as HTMLTableRowElement).style.background = "")
                }
              >
                <Td>
                  <code style={{ fontSize: "0.78rem" }}>{r.reservation_id}</code>
                </Td>
                <Td>{r.property_id}</Td>
                <Td>
                  {r.guest_first_name || r.guest_last_name
                    ? `${r.guest_first_name ?? ""} ${r.guest_last_name ?? ""}`.trim()
                    : <span style={{ color: "#9ca3af" }}>Loading…</span>}
                </Td>
                <Td>
                  {r.guest_email ? (
                    <span>
                      <div>{r.guest_email}</div>
                      <div style={{ color: "#6b7280" }}>{r.guest_phone}</div>
                    </span>
                  ) : (
                    <span style={{ color: "#9ca3af" }}>—</span>
                  )}
                </Td>
                <Td>{fmt(r.check_in)}</Td>
                <Td>{fmt(r.check_out)}</Td>
                <Td>{r.num_guests}</Td>
                <Td>
                  {Number(r.total_amount).toLocaleString("en-US", {
                    style: "currency",
                    currency: r.currency,
                  })}
                </Td>
                <Td>
                  <span
                    style={{
                      padding: "2px 8px",
                      borderRadius: "12px",
                      background: statusColor(r.status) + "20",
                      color: statusColor(r.status),
                      fontWeight: 600,
                      fontSize: "0.78rem",
                      textTransform: "capitalize",
                    }}
                  >
                    {r.status}
                  </span>
                </Td>
                <Td>{fmt(r.created_at)}</Td>
                <Td>
                  <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
                    <input
                      type="text"
                      value={msgInputs[r.reservation_id] ?? ""}
                      onChange={(e) =>
                        setMsgInputs((s) => ({
                          ...s,
                          [r.reservation_id]: e.target.value,
                        }))
                      }
                      onKeyDown={(e) =>
                        e.key === "Enter" && sendRowMessage(r.reservation_id)
                      }
                      placeholder="Message..."
                      style={{ ...inputStyle, width: "140px", fontSize: "0.78rem", padding: "3px 6px" }}
                    />
                    <button
                      onClick={() => sendRowMessage(r.reservation_id)}
                      disabled={msgSending[r.reservation_id]}
                      style={{ ...btnStyle, padding: "3px 8px", fontSize: "0.78rem" }}
                    >
                      {msgSending[r.reservation_id] ? "…" : "Send"}
                    </button>
                  </div>
                  {msgResult[r.reservation_id] && (
                    <div
                      style={{
                        fontSize: "0.72rem",
                        color: msgResult[r.reservation_id].startsWith("✓")
                          ? "#16a34a"
                          : "#dc2626",
                        marginTop: "2px",
                      }}
                    >
                      {msgResult[r.reservation_id]}
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Pagination ── */}
      <div style={{ display: "flex", gap: "0.5rem", marginTop: "1rem", alignItems: "center" }}>
        <button
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={page === 1}
          style={btnStyle}
        >
          ← Prev
        </button>
        <span style={{ fontSize: "0.875rem" }}>
          Page {page} of {totalPages} ({total} total)
        </span>
        <button
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          disabled={page === totalPages}
          style={btnStyle}
        >
          Next →
        </button>
      </div>
    </div>
  );
}

// ── Micro style helpers ───────────────────────────────────────────────────────

function Th({
  children,
  sortable,
  onClick,
}: {
  children: React.ReactNode;
  sortable?: boolean;
  onClick?: () => void;
}) {
  return (
    <th
      onClick={onClick}
      style={{
        padding: "8px 12px",
        fontWeight: 600,
        whiteSpace: "nowrap",
        cursor: sortable || onClick ? "pointer" : "default",
        userSelect: "none",
      }}
    >
      {children}
    </th>
  );
}

function Td({ children }: { children: React.ReactNode }) {
  return (
    <td style={{ padding: "8px 12px", verticalAlign: "middle", whiteSpace: "nowrap" }}>
      {children}
    </td>
  );
}

const inputStyle: React.CSSProperties = {
  padding: "5px 8px",
  border: "1px solid #d1d5db",
  borderRadius: "6px",
  fontSize: "0.875rem",
  outline: "none",
};

const selectStyle: React.CSSProperties = {
  ...inputStyle,
  background: "white",
};

const btnStyle: React.CSSProperties = {
  padding: "6px 14px",
  background: "#1d4ed8",
  color: "white",
  border: "none",
  borderRadius: "6px",
  cursor: "pointer",
  fontSize: "0.875rem",
  fontWeight: 500,
};