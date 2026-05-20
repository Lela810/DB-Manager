export default function MetricsPanel({ systemMetrics, instanceMetrics, selected }) {
  const updatedAt = systemMetrics?.ts || instanceMetrics?.ts || null;

  return (
    <section className="panel metrics-panel">
      <div className="section-heading">
        <h2>Monitoring</h2>
        <span className="metrics-stamp">{updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString("en-GB", { hour12: false })}` : "Waiting for data"}</span>
      </div>
      <div className="metric-grid">
        <article>
          <h3>Server</h3>
          <p>Host: {systemMetrics?.host || "-"}</p>
          <p>CPU: {systemMetrics?.cpuLoadPercent ?? "-"}%</p>
          <p>
            RAM: {systemMetrics?.memoryUsedGB ?? "-"} / {systemMetrics?.memoryTotalGB ?? "-"} GB
          </p>
          <p>Uptime: {systemMetrics ? Math.floor(systemMetrics.uptimeSeconds / 3600) : "-"} h</p>
        </article>

        <article>
          <h3>Selected Instance</h3>
          <p>Name: {selected?.name || "-"}</p>
          <p>Engine: {instanceMetrics?.engine || "-"}</p>
          <p>Connections: {instanceMetrics?.activeConnections ?? "-"}</p>
          <p>Objects: {instanceMetrics?.objectCount ?? "-"}</p>
        </article>
      </div>
    </section>
  );
}
