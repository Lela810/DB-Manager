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

  // mariadb / default
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" style={style}>
      <ellipse cx="8" cy="4" rx="4.8" ry="1.8" />
      <path d="M3.2 4v5.4C3.2 10.4 5.3 12 8 12s4.8-1.6 4.8-2.6V4" />
      <path d="M3.2 6.7C3.2 7.7 5.3 9.3 8 9.3s4.8-1.6 4.8-2.6" />
    </svg>
  );
}
