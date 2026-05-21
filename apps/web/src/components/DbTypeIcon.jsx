export default function DbTypeIcon({ type, size = 18 }) {
  const t = String(type || "").toLowerCase();
  const style = { width: size, height: size, flexShrink: 0 };

  if (t === "postgres") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" style={style}>
        <path d="M5 12.5V4.7c0-1.8 1.6-3.2 3.6-3.2 1.9 0 3.4 1.3 3.4 3 0 1.6-1.3 2.8-3 2.8H7.6" />
        <path d="M7.6 7.3c1.7 0 3 .8 3 2.3 0 1.7-1.4 3-3.3 3-1 0-1.9-.3-2.3-.7" />
      </svg>
    );
  }

  if (t === "mongodb") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" style={style}>
        <path d="M8 2.1c1.8 1.8 3.1 4 3.1 6.4 0 2.6-1.4 4.3-3.1 5.4-1.7-1.1-3.1-2.8-3.1-5.4 0-2.4 1.3-4.6 3.1-6.4Z" />
        <path d="M8 1.8v11.9" />
      </svg>
    );
  }

  if (t === "mysql") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" style={style}>
        <path d="M4.4 10.8c0-2.9 2.1-5.3 5-5.3 1.2 0 2.2.4 2.9 1" />
        <path d="M3.8 8.8c.8.9 2.2 1.2 3.7 1.2 1.8 0 3.6-.5 4.7-1.6" />
        <path d="M4.2 12.7c1.1-.2 2-.8 2.7-1.8" />
      </svg>
    );
  }

  if (t === "influxdb") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" style={style}>
        <circle cx="8" cy="8" r="5.2" />
        <path d="M8 8V4.7" />
        <path d="M8 8L10.6 9.4" />
      </svg>
    );
  }

  if (t === "prometheus") {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" style={style}>
        <path d="M3.4 10.7c.8-2 2.4-3.3 4.6-3.8 2-.5 3.6-1.5 4.6-3.2" />
        <circle cx="4.1" cy="11.5" r="1.2" />
        <circle cx="12" cy="3.9" r="1" />
      </svg>
    );
  }

  // mariadb / default
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" style={style}>
      <ellipse cx="8" cy="4" rx="4.8" ry="1.8" />
      <path d="M3.2 4v5.4C3.2 10.4 5.3 12 8 12s4.8-1.6 4.8-2.6V4" />
      <path d="M3.2 6.7C3.2 7.7 5.3 9.3 8 9.3s4.8-1.6 4.8-2.6" />
    </svg>
  );
}
