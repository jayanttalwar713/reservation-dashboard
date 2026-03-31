import React from "react";
import ReservationsTable from "./components/ReservationsTable";

export default function App() {
  return (
    <div style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", maxWidth: "1400px", margin: "0 auto" }}>
      <h1 style={{ marginBottom: "1.5rem" }}>Reservations Dashboard</h1>
      <ReservationsTable />
    </div>
  );
}