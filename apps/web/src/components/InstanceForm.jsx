import { useEffect, useState } from "react";
import DbTypeIcon from "./DbTypeIcon";

const DB_TYPES = [
  { value: "mariadb", label: "MariaDB" },
  { value: "mysql", label: "MySQL" },
  { value: "postgres", label: "PostgreSQL" },
  { value: "mongodb", label: "MongoDB" },
  { value: "influxdb", label: "InfluxDB" },
  { value: "prometheus", label: "Prometheus" },
];

function TypePicker({ value, onChange }) {
  return (
    <div className="type-picker">
      {DB_TYPES.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`type-picker-btn${value === opt.value ? " active" : ""}`}
          onClick={() => onChange(opt.value)}
        >
          <DbTypeIcon type={opt.value} size={22} />
          <span>{opt.label}</span>
        </button>
      ))}
    </div>
  );
}

const emptyState = {
  name: "",
  type: "mariadb",
  hostPort: "3306",
  user: "",
  password: "",
  database: "",
  collection: "",
  mongoUri: "",
  dockerManaged: true,
};

function portByType(type) {
  if (type === "mysql") return "3306";
  if (type === "postgres") return "5432";
  if (type === "mongodb") return "27017";
  if (type === "influxdb") return "8086";
  if (type === "prometheus") return "9090";
  return "3306";
}

export default function InstanceForm({ selected, onSave, onCancel, busy = false }) {
  const [form, setForm] = useState(emptyState);

  useEffect(() => {
    if (!selected) {
      setForm(emptyState);
      return;
    }

    setForm({
      ...emptyState,
      ...selected,
      password: "",
      collection: "",
      mongoUri: "",
    });
  }, [selected]);

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleTypeChange(nextType) {
    setForm((prev) => ({
      ...prev,
      type: nextType,
      hostPort: portByType(nextType),
      database:
        nextType === "prometheus"
          ? (prev.database || "prometheus")
          : prev.database,
    }));
  }

  function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (hasInvalidInfluxPassword) return;
    const payload = {
      ...form,
      dockerManaged: true,
      database:
        form.type === "mongodb"
          ? (form.database || "demoapp")
          : form.type === "prometheus"
            ? (form.database || "prometheus")
            : form.database,
    };
    onSave(payload);
  }

  const isMongo = form.type === "mongodb";
  const isInflux = form.type === "influxdb";
  const influxPasswordLength = String(form.password || "").length;
  const hasInvalidInfluxPassword =
    isInflux &&
    influxPasswordLength > 0 &&
    (influxPasswordLength < 8 || influxPasswordLength > 72);

  return (
    <form className="panel form" onSubmit={submit}>
      <h2>{selected ? "Edit Instance" : "New Instance"}</h2>

      <label>
        Name
        <input value={form.name} onChange={(e) => updateField("name", e.target.value)} required />
      </label>

      <label>
        Type
      </label>
      <TypePicker value={form.type} onChange={handleTypeChange} />

      <p>
        A Docker container is always created automatically for every instance.
        First-time image pulls can take a bit longer.
      </p>

      <label>
        External Host Port
        <input value={form.hostPort} onChange={(e) => updateField("hostPort", e.target.value)} required disabled={busy} />
      </label>

      {!isInflux && (
        <label>
          User
          <input value={form.user} onChange={(e) => updateField("user", e.target.value)} disabled={busy} />
        </label>
      )}

      {isInflux && (
        <p className="field-hint">
          Organization is set automatically from the instance name.
        </p>
      )}

      <label>
        Password
        <input
          type="password"
          value={form.password}
          onChange={(e) => updateField("password", e.target.value)}
          disabled={busy}
          minLength={isInflux ? 8 : undefined}
          maxLength={isInflux ? 72 : undefined}
          aria-invalid={hasInvalidInfluxPassword ? "true" : "false"}
        />
        {isInflux && (
          <span className="field-hint">
            InfluxDB password must be 8-72 characters when provided.
          </span>
        )}
        {hasInvalidInfluxPassword && (
          <span className="field-hint error">
            Password length is {influxPasswordLength}. Use 8-72 characters.
          </span>
        )}
      </label>

      {isMongo ? (
        <label>
          Collection
          <input value={form.collection} onChange={(e) => updateField("collection", e.target.value)} required disabled={busy} />
        </label>
      ) : isInflux ? (
        <label>
          Bucket
          <input value={form.database} onChange={(e) => updateField("database", e.target.value)} required disabled={busy} />
        </label>
      ) : (
        <label>
          Database
          <input value={form.database} onChange={(e) => updateField("database", e.target.value)} required disabled={busy} />
        </label>
      )}

      {selected && isMongo && (
        <label>
          Mongo URI (optional)
          <input
            placeholder="mongodb://user:pass@host:27017/db"
            value={form.mongoUri}
            onChange={(e) => updateField("mongoUri", e.target.value)}
          />
        </label>
      )}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy || hasInvalidInfluxPassword}>
          {busy ? "Creating..." : "Save"}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
