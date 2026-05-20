import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import DbTypeIcon from "./DbTypeIcon";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function portsByType(type) {
  if (type === "postgres") return { internal: "5432", external: "5432" };
  if (type === "mongodb") return { internal: "27017", external: "27017" };
  return { internal: "3306", external: "3306" };
}

function getConnectionHost(instance, hostIp) {
  const fallbackHost = hostIp || "127.0.0.1";
  if (!instance) return fallbackHost;
  if (instance.dockerManaged) return fallbackHost;
  const rawHost = String(instance.host || "").trim();
  const normalizedHost = rawHost.toLowerCase();
  if (!normalizedHost || normalizedHost === "localhost" || normalizedHost === "127.0.0.1") {
    return fallbackHost;
  }
  return rawHost;
}

function buildConnString(instance, hostIp) {
  if (!instance) return "";
  const host = getConnectionHost(instance, hostIp);
  const port = String(instance.hostPort || instance.port || "");
  const db = instance.database || "";
  const user = instance.user || "";
  const pwd = instance.hasPassword ? "<configured>" : "";
  if (instance.type === "postgres") return `postgresql://${user}:${pwd}@${host}:${port}/${db}`;
  if (instance.type === "mongodb")
    return `mongodb://${user}:${pwd}@${host}:${port}/${db || "admin"}?authSource=admin`;
  return `mysql://${user}:${pwd}@${host}:${port}/${db}`;
}

function typeLabel(type) {
  if (type === "postgres") return "PostgreSQL";
  if (type === "mongodb") return "MongoDB";
  return "MariaDB";
}

function buildConnDetails(instance, hostIp) {
  if (!instance) return "";
  const host = getConnectionHost(instance, hostIp);
  const port = String(instance.hostPort || instance.port || "");
  const db = instance.database || "";
  const user = instance.user || "";
  const pwd = instance.hasPassword ? "<configured>" : "";
  const typeName =
    instance.type === "postgres"
      ? "PostgreSQL"
      : instance.type === "mongodb"
        ? "MongoDB"
        : "MariaDB";
  return [
    `Name: ${instance.name || ""}`,
    `Type: ${typeName}`,
    `Host: ${host}`,
    `Port: ${port}`,
    `Database: ${db}`,
    `User: ${user}`,
    `Password: ${pwd}`,
    `URI: ${buildConnString(instance, hostIp)}`,
  ].join("\n");
}

function formatCount(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return num.toLocaleString();
}

function formatBytes(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let size = num;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  const digits = size >= 10 || unitIndex === 0 ? 0 : 1;
  return `${size.toFixed(digits)} ${units[unitIndex]}`;
}

function objectCountLabel(type) {
  return type === "mongodb" ? "Collections" : "Tables";
}

function entryCountLabel(type) {
  return type === "mongodb" ? "Documents" : "Entries";
}

function shellClientLabel(type) {
  if (type === "postgres") return "psql";
  if (type === "mongodb") return "mongosh";
  return "mariadb";
}

function shellTabLabel(type) {
  if (type === "postgres") return "PostgreSQL CLI";
  if (type === "mongodb") return "MongoDB CLI";
  return "MariaDB CLI";
}

function cleanShellOutput(output) {
  return String(output || "")
    .replace(/\u001B\[[0-?]*[ -\/]*[@-~]/g, "")
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, "")
    .replace(/\u001B[()#;?]*[0-9A-Za-z]/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

async function copyText(text) {
  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const el = document.createElement("textarea");
  el.value = text;
  el.style.position = "absolute";
  el.style.left = "-9999px";
  document.body.appendChild(el);
  el.select();
  document.execCommand("copy");
  document.body.removeChild(el);
}

// ─── Mini UI ──────────────────────────────────────────────────────────────────

function MeterBar({ value, max = 100, warning = 70, danger = 90 }) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  const color =
    pct >= danger ? "var(--error,#e55)" : pct >= warning ? "#f90" : "var(--accent)";
  return (
    <div className="meter-bar">
      <div className="meter-bar-fill" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

function Sparkline({ data, color = "var(--accent)", height = 44 }) {
  if (!data || data.length < 2) {
    return (
      <div style={{ height, display: "flex", alignItems: "center" }}>
        <span style={{ color: "var(--muted)", fontSize: "0.75rem" }}>Collecting data…</span>
      </div>
    );
  }
  const W = 260;
  const H = height;
  const max = Math.max(...data, 1);
  const pts = data
    .map((v, i) => {
      const x = ((i / (data.length - 1)) * W).toFixed(1);
      const y = (H - 2 - (v / max) * (H - 4)).toFixed(1);
      return `${x},${y}`;
    })
    .join(" ");
  const fillPts = `0,${H} ${pts} ${W},${H}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height }} preserveAspectRatio="none">
      <polygon points={fillPts} fill={color} fillOpacity="0.12" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

function TabBar({ tabs, active, onChange }) {
  return (
    <nav className="tab-bar">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`tab-btn${active === tab.id ? " active" : ""}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

const INSTANCE_TABS = [
  { id: "dashboard", label: "Dashboard" },
  { id: "settings", label: "Settings" },
  { id: "users", label: "User Management" },
  { id: "metrics", label: "Metrics" },
  { id: "shell", label: "Shell" },
  { id: "logs", label: "Logs" },
  { id: "container", label: "Container" },
];
const VALID_IDS = INSTANCE_TABS.map((t) => t.id);

// ─── Main component ───────────────────────────────────────────────────────────

export default function InstanceSettingsPanel({
  instance,
  onSave,
  busy,
  database = "",
  instanceMetrics,
  onDelete,
}) {
  const [form, setForm] = useState(null);
  const [containerDetails, setContainerDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [users, setUsers] = useState([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState("");
  const [permissions, setPermissions] = useState([]);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [permissionsError, setPermissionsError] = useState("");
  const [savingPermissionKey, setSavingPermissionKey] = useState("");
  const [userPasswords, setUserPasswords] = useState({});
  const [savingUserKey, setSavingUserKey] = useState("");
  const [newUserUsername, setNewUserUsername] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserHost, setNewUserHost] = useState("localhost");
  const [creatingUser, setCreatingUser] = useState(false);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [cpuHistory, setCpuHistory] = useState([]);
  const [memHistory, setMemHistory] = useState([]);
  const [copied, setCopied] = useState(false);
  const [shellCommand, setShellCommand] = useState("");
  const [shellOutput, setShellOutput] = useState("");
  const [shellSessionId, setShellSessionId] = useState("");
  const [shellCursor, setShellCursor] = useState(0);
  const [shellConnecting, setShellConnecting] = useState(false);
  const [shellError, setShellError] = useState("");
  const [logsText, setLogsText] = useState("");
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState("");
  const [runtimeHostIp, setRuntimeHostIp] = useState("");
  const shellCursorRef = useRef(0);
  const shellSessionIdRef = useRef("");
  const shellSessionOwnerRef = useRef("");
  const shellOutputRef = useRef(null);
  const logsOutputRef = useRef(null);

  const isDatabaseView = !!database;
  const displayDatabase = database || instance?.database;
  const isRunning = instance?.docker?.status === "running";
  const canManageAccess =
    !instance?.dockerManaged || !instance?.docker || instance?.docker?.status === "running";

  const containerMetrics = useMemo(() => {
    const r = containerDetails?.resources;
    if (!r) return null;
    return {
      cpu: r.cpuPercent ?? 0,
      memoryUsage: r.memoryUsageMiB ?? 0,
      memoryLimit: r.memoryLimitMiB ?? 0,
      memoryPercent: r.memoryPercent ?? 0,
    };
  }, [containerDetails]);

  // Restore persisted tab when switching instances
  useEffect(() => {
    if (!instance?.id) return;
    if (isDatabaseView) { setActiveTab("permissions"); return; }
    const saved = localStorage.getItem(`db-mgr-tab-${instance.id}`);
    setActiveTab(saved && VALID_IDS.includes(saved) ? saved : "dashboard");
  }, [instance?.id, isDatabaseView]);

  // Reset form fields when instance id changes
  useEffect(() => {
    if (!instance) {
      setForm(null);
      setContainerDetails(null);
      setUsers([]);
      setPermissions([]);
      setUserPasswords({});
      setCpuHistory([]);
      setMemHistory([]);
      setShellCommand("");
      setShellOutput("");
      setShellSessionId("");
      setShellCursor(0);
      setShellConnecting(false);
      setShellError("");
      setLogsText("");
      return;
    }
    setForm({
      id: instance.id,
      name: instance.name || "",
      type: instance.type || "mariadb",
      hostPort: String(instance.hostPort || instance.docker?.hostPort || portsByType(instance.type).external),
      user: instance.user || "",
      password: "",
      database: instance.database || "",
      mongoUri: "",
    });
    setNewUserHost("localhost");

    setShellCommand("");
    setShellOutput("");
    setShellSessionId("");
    setShellCursor(0);
    setShellConnecting(false);
    setShellError("");
  }, [instance?.id]);

  useEffect(() => {
    shellCursorRef.current = shellCursor;
  }, [shellCursor]);

  useEffect(() => {
    shellSessionIdRef.current = shellSessionId;
  }, [shellSessionId]);

  // Load users / container details / permissions when instance changes
  useEffect(() => {
    if (!instance?.id) return;
    if (!canManageAccess) {
      setUsers([]);
      setPermissions([]);
      return;
    }

    async function loadPanelData() {
      setDetailsError("");
      setUsersError("");
      setPermissionsError("");

      if (!isDatabaseView) {
        setDetailsLoading(true);
        setUsersLoading(true);
        try {
          const details = await api.getContainerDetails(instance.id);
          setContainerDetails(details);
        } catch (error) {
          setDetailsError(error.message || "Failed to load container details.");
        } finally {
          setDetailsLoading(false);
        }
        try {
          const response = await api.getDatabaseUsers(instance.id);
          setUsers(response?.users || []);
        } catch (error) {
          setUsersError(error.message || "Failed to load instance users.");
        } finally {
          setUsersLoading(false);
        }
      } else {
        setPermissionsLoading(true);
        try {
          const response = await api.getDatabasePermissions(instance.id, displayDatabase);
          setPermissions(response?.users || []);
        } catch (error) {
          setPermissionsError(error.message || "Failed to load database permissions.");
        } finally {
          setPermissionsLoading(false);
        }
      }
    }

    loadPanelData();
  }, [instance?.id, isDatabaseView, displayDatabase, canManageAccess]);

  // Track metrics history whenever containerDetails refreshes
  useEffect(() => {
    if (!containerDetails?.resources) return;
    const { cpuPercent, memoryPercent } = containerDetails.resources;
    setCpuHistory((prev) => [...prev.slice(-29), cpuPercent ?? 0]);
    setMemHistory((prev) => [...prev.slice(-29), memoryPercent ?? 0]);
  }, [containerDetails]);

  // Poll container details every 5 s on Metrics tab
  useEffect(() => {
    if (activeTab !== "metrics" || !instance?.id || !canManageAccess) return;
    const timer = setInterval(async () => {
      try {
        const details = await api.getContainerDetails(instance.id);
        setContainerDetails(details);
      } catch {}
    }, 5000);
    return () => clearInterval(timer);
  }, [activeTab, instance?.id, canManageAccess]);

  async function loadLogs(tail = 300) {
    if (!instance?.id) return;
    setLogsLoading(true);
    setLogsError("");
    try {
      const out = await api.getInstanceLogs(instance.id, tail);
      setLogsText(String(out?.logs || ""));
    } catch (error) {
      setLogsError(error.message || "Failed to load logs.");
    } finally {
      setLogsLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab !== "logs" || !instance?.id || !canManageAccess) return;
    loadLogs(500);
    const timer = setInterval(() => {
      loadLogs(500);
    }, 5000);
    return () => clearInterval(timer);
  }, [activeTab, instance?.id, canManageAccess]);

  useEffect(() => {
    if (!logsOutputRef.current) return;
    logsOutputRef.current.scrollTop = logsOutputRef.current.scrollHeight;
  }, [logsText]);

  useEffect(() => {
    if (!shellOutputRef.current) return;
    shellOutputRef.current.scrollTop = shellOutputRef.current.scrollHeight;
  }, [shellOutput]);

  function switchTab(tab) {
    setActiveTab(tab);
    if (instance?.id) localStorage.setItem(`db-mgr-tab-${instance.id}`, tab);
  }

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function onTypeChange(newType) {
    setForm((prev) => ({ ...prev, type: newType, hostPort: portsByType(newType).external }));
  }

  function handleSave(event) {
    event.preventDefault();
    if (!form?.id) return;
    const payload = {
      name: form.name,
      type: form.type,
      hostPort: form.hostPort,
      user: form.user,
      password: form.password,
      mongoUri: form.mongoUri,
    };
    onSave(form.id, payload);
  }

  async function handleCopyConnection() {
    try {
      await copyText(buildConnDetails(instance, runtimeHostIp));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  }

  useEffect(() => {
    let cancelled = false;

    async function loadRuntimeInfo() {
      try {
        const info = await api.getRuntimeInfo();
        if (cancelled) return;
        const detectedIp = String(info?.hostIp || "").trim();
        setRuntimeHostIp(detectedIp);
      } catch {
        if (!cancelled) {
          setRuntimeHostIp("");
        }
      }
    }

    loadRuntimeInfo();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "shell" || !instance?.id || !canManageAccess || shellSessionId) {
      return;
    }

    let cancelled = false;

    async function openShellSession() {
      setShellConnecting(true);
      setShellError("");
      try {
        const response = await api.createInstanceShellSession(instance.id);
        if (cancelled) {
          return;
        }
        shellSessionOwnerRef.current = instance.id;
        setShellSessionId(response?.sessionId || "");
        setShellCursor(Number(response?.cursor || 0));
      } catch (error) {
        if (!cancelled) {
          setShellError(error.message || "Failed to open shell session.");
        }
      } finally {
        setShellConnecting(false);
      }
    }

    openShellSession();

    return () => {
      cancelled = true;
    };
  }, [activeTab, canManageAccess, instance?.id, shellSessionId]);

  useEffect(() => {
    if (activeTab !== "shell" || !instance?.id || !shellSessionId) {
      return;
    }

    let stopped = false;

    async function pollShellOutput() {
      try {
        const response = await api.readInstanceShellSessionOutput(
          instance.id,
          shellSessionId,
          shellCursorRef.current,
        );
        if (stopped) {
          return;
        }
        if (response?.output) {
          setShellOutput((prev) => `${prev}${cleanShellOutput(response.output)}`);
        }
        setShellCursor(Number(response?.cursor || shellCursorRef.current));
        if (response?.closed) {
          setShellError("Shell session closed.");
        }
      } catch (error) {
        if (!stopped) {
          setShellError(error.message || "Shell session polling failed.");
        }
      }
    }

    pollShellOutput();
    const timer = setInterval(pollShellOutput, 700);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [activeTab, instance?.id, shellSessionId]);

  useEffect(() => {
    const currentSessionId = shellSessionIdRef.current;
    const currentOwnerId = shellSessionOwnerRef.current;
    const shouldKeepSession =
      activeTab === "shell" &&
      !!instance?.id &&
      !!currentSessionId &&
      currentOwnerId === instance.id;

    if (shouldKeepSession || !currentSessionId || !currentOwnerId) {
      return;
    }

    shellSessionIdRef.current = "";
    shellSessionOwnerRef.current = "";
    setShellSessionId("");
    setShellCursor(0);
    setShellConnecting(false);
    api.closeInstanceShellSession(currentOwnerId, currentSessionId).catch(() => null);
  }, [activeTab, instance?.id, shellSessionId]);

  async function sendShellInput(event) {
    event.preventDefault();
    if (!instance?.id || !shellSessionId) return;
    try {
      const payload = shellCommand.endsWith("\n") ? shellCommand : `${shellCommand}\n`;
      await api.sendInstanceShellSessionInput(instance.id, shellSessionId, payload);
      setShellCommand("");
      setShellError("");
    } catch (error) {
      setShellError(error.message || "Failed to send shell input.");
    }
  }

  async function sendShellControl(control) {
    if (!instance?.id || !shellSessionId) return;
    try {
      await api.sendInstanceShellSessionInput(instance.id, shellSessionId, control);
      setShellError("");
    } catch (error) {
      setShellError(error.message || "Failed to send shell control sequence.");
    }
  }

  async function createNewUser(event) {
    event.preventDefault();
    if (!newUserUsername || !newUserPassword || !instance?.id) return;
    setCreatingUser(true);
    try {
      await api.createDatabaseUser(instance.id, {
        username: newUserUsername,
        password: newUserPassword,
        host: newUserHost || "localhost",
      });
      setNewUserUsername("");
      setNewUserPassword("");
      setNewUserHost("localhost");
      const response = await api.getDatabaseUsers(instance.id);
      setUsers(response?.users || []);
    } catch (error) {
      setUsersError(error.message || "Failed to create user.");
    } finally {
      setCreatingUser(false);
    }
  }

  async function updateUserPassword(user) {
    const key = userKey(user);
    const newPassword = userPasswords[key];
    if (!newPassword || !instance?.id) return;
    setSavingUserKey(key);
    try {
      await api.updateDatabaseUser(instance.id, user.username, {
        password: newPassword,
        host: user.host,
      });
      setUserPasswords((prev) => { const next = { ...prev }; delete next[key]; return next; });
      const response = await api.getDatabaseUsers(instance.id);
      setUsers(response?.users || []);
    } catch (error) {
      setUsersError(error.message || "Failed to update password.");
    } finally {
      setSavingUserKey("");
    }
  }

  function userKey(user) {
    return `${user.username}@${user.host || "default"}`;
  }

  function userCapabilities(user) {
    if (user.roles && user.roles.length) {
      const names = user.roles.map((r) => (typeof r === "string" ? r : r.role || r.db || "?"));
      return names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : "");
    }
    if (user.privileges && user.privileges.length) {
      return user.privileges.slice(0, 3).join(", ") + (user.privileges.length > 3 ? "…" : "");
    }
    if (user.isSuperuser) return "superuser";
    return "login";
  }

  async function togglePermission(user) {
    if (!instance?.id || !displayDatabase) return;
    const key = userKey(user);
    setSavingPermissionKey(key);
    try {
      await api.setDatabasePermission(instance.id, displayDatabase, user.username, {
        host: user.host,
        hasAccess: !user.hasAccess,
      });
      const response = await api.getDatabasePermissions(instance.id, displayDatabase);
      setPermissions(response?.users || []);
    } catch (error) {
      setPermissionsError(error.message || "Failed to update permission.");
    } finally {
      setSavingPermissionKey("");
    }
  }

  async function reloadPermissions() {
    if (!instance?.id || !displayDatabase) return;
    setPermissionsLoading(true);
    setPermissionsError("");
    try {
      const response = await api.getDatabasePermissions(instance.id, displayDatabase);
      setPermissions(response?.users || []);
    } catch (error) {
      setPermissionsError(error.message || "Failed to load database permissions.");
    } finally {
      setPermissionsLoading(false);
    }
  }

  if (!instance && !isDatabaseView) {
    return (
      <section className="panel settings-panel">
        <h2>Settings</h2>
        <p>Select an instance to view its details.</p>
      </section>
    );
  }

  const host = getConnectionHost(instance, runtimeHostIp);
  const port = String(instance?.hostPort || instance?.port || "");
  const typeName = typeLabel(instance?.type);

  return (
    <section className="panel settings-panel">
      <h2>{isDatabaseView ? `Database: ${displayDatabase}` : (instance?.name || "Settings")}</h2>
      {!canManageAccess && (
        <p className="tree-note error">Instance is not running. Start it to manage users or permissions.</p>
      )}

      {!isDatabaseView && <TabBar tabs={INSTANCE_TABS} active={activeTab} onChange={switchTab} />}

      {/* ── Dashboard ── */}
      {!isDatabaseView && activeTab === "dashboard" && (
        <div className="tab-content">
          <div className="dash-row">
            <div className="dash-card">
              <h3>Instance Info</h3>
              <div className="dash-type-row">
                <DbTypeIcon type={instance?.type} size={20} />
                <span className="dash-type-label">{typeName}</span>
                <span className={`status-pill ${isRunning ? "running" : "stopped"}`}>
                  {isRunning ? "Running" : "Stopped"}
                </span>
              </div>
              <dl className="dash-dl">
                <dt>Host</dt><dd>{host}</dd>
                <dt>Port</dt><dd>{port}</dd>
                <dt>User</dt><dd>{instance?.user || "—"}</dd>
                <dt>Database</dt><dd>{instance?.database || "—"}</dd>
              </dl>
            </div>

            <div className="dash-card">
              <h3>Connection String</h3>
              <code className="dash-uri">{buildConnString(instance, runtimeHostIp)}</code>
              <div className="inline-actions" style={{ marginTop: "0.75rem" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleCopyConnection}
                >
                  {copied ? "Copied!" : "Copy All Connection Details"}
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    if (!instance?.id) return;
                    if (window.confirm(`Delete instance '${instance.name}'? This cannot be undone.`)) {
                      onDelete?.(instance.id);
                    }
                  }}
                >
                  Delete Instance
                </button>
              </div>
            </div>
          </div>

          {(containerMetrics || instanceMetrics) && (
            <div className="dash-row">
              {containerMetrics && (
                <div className="dash-card">
                  <h3>Resources</h3>
                  <p className="dash-stat-label">CPU <span>{containerMetrics.cpu}%</span></p>
                  <MeterBar value={containerMetrics.cpu} />
                  <p className="dash-stat-label" style={{ marginTop: "0.6rem" }}>
                    Memory <span>{containerMetrics.memoryUsage} / {containerMetrics.memoryLimit} MiB ({containerMetrics.memoryPercent}%)</span>
                  </p>
                  <MeterBar value={containerMetrics.memoryPercent} warning={60} danger={85} />
                </div>
              )}
              {instanceMetrics && (
                <div className="dash-card">
                  <h3>Database Stats</h3>
                  <dl className="dash-dl">
                    <dt>Engine</dt><dd>{instanceMetrics.engine || "—"}</dd>
                    <dt>Connections</dt><dd>{instanceMetrics.activeConnections ?? "—"}</dd>
                    <dt>Databases</dt><dd>{formatCount(instanceMetrics.databaseCount)}</dd>
                    <dt>{objectCountLabel(instance?.type)}</dt><dd>{formatCount(instanceMetrics.tableCount ?? instanceMetrics.objectCount)}</dd>
                    <dt>{entryCountLabel(instance?.type)}</dt><dd>{formatCount(instanceMetrics.entryCount)}</dd>
                    <dt>Storage</dt><dd>{formatBytes(instanceMetrics.storageUsageBytes)}</dd>
                  </dl>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Settings ── */}
      {!isDatabaseView && activeTab === "settings" && (
        <div className="tab-content">
          <p className="warn-box">Changes to user, password, or host port will restart the container.</p>
          <form onSubmit={handleSave} className="settings-form">
            <label>Name<input value={form?.name || ""} onChange={(e) => updateField("name", e.target.value)} required /></label>
            <label>
              Type
              <input value={typeLabel(form?.type)} disabled readOnly />
            </label>
            <label>External Host Port<input value={form?.hostPort || ""} onChange={(e) => updateField("hostPort", e.target.value)} /></label>
            <label>User<input value={form?.user || ""} onChange={(e) => updateField("user", e.target.value)} /></label>
            <label>Password (leave empty to keep current)<input type="password" value={form?.password || ""} onChange={(e) => updateField("password", e.target.value)} /></label>
            {form?.type === "mongodb" && (
              <label>Mongo URI (optional)<input value={form?.mongoUri || ""} onChange={(e) => updateField("mongoUri", e.target.value)} /></label>
            )}
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>Save Settings</button>
            </div>
          </form>
        </div>
      )}

      {/* ── User Management ── */}
      {!isDatabaseView && activeTab === "users" && (
        <div className="tab-content">
          <div className="settings-section">
            <div className="section-heading"><h3>Create User</h3></div>
            <form onSubmit={createNewUser} className="query-block">
              <div className="user-create-grid">
                <input type="text" placeholder="Username" value={newUserUsername} onChange={(e) => setNewUserUsername(e.target.value)} disabled={creatingUser} required />
                <input type="password" placeholder="Password" value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} disabled={creatingUser} required />
                <input type="text" placeholder="Host" value={newUserHost} onChange={(e) => setNewUserHost(e.target.value)} disabled={creatingUser} />
                <button type="submit" className="btn btn-primary" disabled={creatingUser || !newUserUsername || !newUserPassword}>
                  {creatingUser ? "Creating…" : "Create User"}
                </button>
              </div>
            </form>
            {usersError && <p className="tree-note error" style={{ marginTop: "0.5rem" }}>{usersError}</p>}
          </div>
          <div className="settings-subsection">
            <h4>Existing Users</h4>
            {usersLoading && <p>Loading users…</p>}
            {!usersLoading && !usersError && users.length === 0 && <p>No users found.</p>}
            {!usersLoading && users.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>User</th><th>Host</th><th>Capabilities</th><th>New Password</th><th>Action</th></tr></thead>
                  <tbody>
                    {users.map((user) => {
                      const key = userKey(user);
                      return (
                        <tr key={key}>
                          <td>{user.username || "—"}</td>
                          <td>{user.host || "—"}</td>
                          <td>{userCapabilities(user)}</td>
                          <td>
                            <input type="password" value={userPasswords[key] || ""} onChange={(e) => setUserPasswords((prev) => ({ ...prev, [key]: e.target.value }))} placeholder="New password" />
                          </td>
                          <td>
                            <button type="button" className="btn tiny" disabled={!userPasswords[key] || savingUserKey === key} onClick={() => updateUserPassword(user)}>
                              {savingUserKey === key ? "Saving…" : "Update"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Metrics ── */}
      {!isDatabaseView && activeTab === "metrics" && (
        <div className="tab-content">
          <div className="dash-row">
            <div className="dash-card" style={{ flex: 1 }}>
              <h3>CPU Usage</h3>
              <p className="dash-stat-label">Current <span>{containerMetrics?.cpu ?? "—"}%</span></p>
              <MeterBar value={containerMetrics?.cpu ?? 0} />
              <div className="sparkline-wrap"><Sparkline data={cpuHistory} color="var(--accent)" /></div>
            </div>
            <div className="dash-card" style={{ flex: 1 }}>
              <h3>Memory Usage</h3>
              <p className="dash-stat-label">
                Current <span>{containerMetrics?.memoryUsage ?? "—"} / {containerMetrics?.memoryLimit ?? "—"} MiB ({containerMetrics?.memoryPercent ?? "—"}%)</span>
              </p>
              <MeterBar value={containerMetrics?.memoryPercent ?? 0} warning={60} danger={85} />
              <div className="sparkline-wrap"><Sparkline data={memHistory} color="#f90" /></div>
            </div>
          </div>
          {instanceMetrics && (
            <div className="dash-card" style={{ marginTop: "0.75rem" }}>
              <h3>Database Statistics</h3>
              <dl className="dash-dl">
                <dt>Engine</dt><dd>{instanceMetrics.engine || "—"}</dd>
                <dt>Active Connections</dt><dd>{formatCount(instanceMetrics.activeConnections)}</dd>
                <dt>Databases</dt><dd>{formatCount(instanceMetrics.databaseCount)}</dd>
                <dt>{objectCountLabel(instance?.type)}</dt><dd>{formatCount(instanceMetrics.tableCount ?? instanceMetrics.objectCount)}</dd>
                <dt>{entryCountLabel(instance?.type)}</dt><dd>{formatCount(instanceMetrics.entryCount)}</dd>
                <dt>Storage Usage</dt><dd>{formatBytes(instanceMetrics.storageUsageBytes)}</dd>
              </dl>
            </div>
          )}
          {!containerMetrics && !instanceMetrics && (
            <p className="tree-note">No metrics available. Instance may be stopped.</p>
          )}
        </div>
      )}

      {/* ── Shell ── */}
      {!isDatabaseView && activeTab === "shell" && (
        <div className="tab-content">
          <p className="tree-note">Interactive {shellTabLabel(instance?.type)} session inside the database container.</p>
          {shellError && <p className="tree-note error">{shellError}</p>}
          <pre ref={shellOutputRef} className="terminal-output">{shellOutput || (shellConnecting ? "Starting database CLI..." : "Waiting for shell prompt...")}</pre>
          <form className="terminal-input-row" onSubmit={sendShellInput}>
            <span className="terminal-prompt">{shellClientLabel(instance?.type)}&gt;</span>
            <textarea
              className="terminal-input"
              value={shellCommand}
              onChange={(e) => setShellCommand(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  sendShellInput(e);
                }
              }}
              placeholder={shellConnecting ? "Starting database CLI..." : "Type a command and press Enter"}
              disabled={!shellSessionId || shellConnecting}
              rows={2}
            />
            <button type="submit" className="btn btn-primary" disabled={!shellSessionId || shellConnecting}>
              Send
            </button>
            <button type="button" className="btn" onClick={() => sendShellControl("\u0003")} disabled={!shellSessionId || shellConnecting}>
              Ctrl+C
            </button>
          </form>
        </div>
      )}

      {/* ── Logs ── */}
      {!isDatabaseView && activeTab === "logs" && (
        <div className="tab-content">
          <div className="section-heading">
            <h3>Container Logs</h3>
            <button
              type="button"
              className="btn tiny"
              onClick={() => loadLogs(500)}
              disabled={logsLoading}
            >
              {logsLoading ? "Loading..." : "Refresh"}
            </button>
          </div>
          {logsError && <p className="tree-note error">{logsError}</p>}
          <pre ref={logsOutputRef} className="terminal-output">{logsText || (logsLoading ? "Loading logs..." : "No logs available.")}</pre>
        </div>
      )}

      {/* ── Container ── */}
      {!isDatabaseView && activeTab === "container" && (
        <div className="tab-content">
          {detailsLoading && <p>Loading container details…</p>}
          {!detailsLoading && detailsError && <p className="tree-note error">{detailsError}</p>}
          {!detailsLoading && containerDetails && (
            <>
              <div className="dash-row">
                <div className="dash-card" style={{ flex: 1 }}>
                  <h3>Container</h3>
                  <dl className="dash-dl">
                    <dt>Name</dt><dd>{containerDetails.name || "—"}</dd>
                    <dt>State</dt><dd>{containerDetails.state || "—"}</dd>
                    <dt>Image</dt><dd>{containerDetails.image || "—"}</dd>
                    <dt>Hostname</dt><dd>{containerDetails.hostname || "—"}</dd>
                    <dt>Restart Policy</dt><dd>{containerDetails.restartPolicy || "—"}</dd>
                    <dt>Command</dt><dd>{(containerDetails.command || []).join(" ") || "—"}</dd>
                  </dl>
                </div>
                <div className="dash-card" style={{ flex: 1 }}>
                  <h3>Network</h3>
                  <dl className="dash-dl">
                    <dt>Networks</dt><dd>{Object.keys(containerDetails.networks || {}).join(", ") || "—"}</dd>
                    <dt>Published Ports</dt>
                    <dd>
                      {Object.entries(containerDetails.ports || {}).length
                        ? Object.entries(containerDetails.ports || {})
                            .map(([containerPort, bindings]) => {
                              const target = Array.isArray(bindings) && bindings.length
                                ? bindings.map((binding) => `${binding.HostIp || "0.0.0.0"}:${binding.HostPort}`).join(", ")
                                : "unpublished";
                              return `${containerPort} -> ${target}`;
                            })
                            .join(" | ")
                        : "—"}
                    </dd>
                    <dt>Mounts</dt><dd>{formatCount((containerDetails.mounts || []).length)}</dd>
                    <dt>Environment</dt><dd>{formatCount((containerDetails.env || []).length)} vars</dd>
                  </dl>
                </div>
              </div>

              <div className="settings-subsection">
                <h4>Mounts</h4>
                {(containerDetails.mounts || []).length > 0 ? (
                  <div className="env-list">
                    {(containerDetails.mounts || []).map((mount) => (
                      <p key={`${mount.source}-${mount.destination}`}>
                        {mount.destination} ({mount.type}) ← {mount.source}
                      </p>
                    ))}
                  </div>
                ) : (
                  <p className="tree-note">No mounts configured.</p>
                )}
              </div>

              <div className="settings-subsection">
                <h4>Environment Variables</h4>
                <div className="env-list">
                  {(containerDetails.env || []).length > 0 ? (
                    (containerDetails.env || []).map((entry) => <p key={entry}>{entry}</p>)
                  ) : (
                    <p>No environment variables available.</p>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── Database Permissions ── */}
      {isDatabaseView && (
        <div className="tab-content">
          <div className="section-heading">
            <h3>Database Permissions</h3>
            <button type="button" className="btn tiny" onClick={reloadPermissions} disabled={permissionsLoading || !canManageAccess}>Reload</button>
          </div>
          {permissionsLoading && <p>Loading permissions…</p>}
          {!permissionsLoading && permissionsError && <p className="tree-note error">{permissionsError}</p>}
          {!permissionsLoading && !permissionsError && permissions.length === 0 && <p>No users found.</p>}
          {!permissionsLoading && permissions.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>User</th><th>Host</th><th>Access</th><th>Action</th></tr></thead>
                <tbody>
                  {permissions.map((user) => {
                    const key = userKey(user);
                    return (
                      <tr key={key}>
                        <td>{user.username || "—"}</td>
                        <td>{user.host || "—"}</td>
                        <td>{user.hasAccess ? "Granted" : "Revoked"}</td>
                        <td>
                          <button type="button" className="btn tiny" disabled={savingPermissionKey === key} onClick={() => togglePermission(user)}>
                            {savingPermissionKey === key ? "Saving…" : user.hasAccess ? "Revoke" : "Grant"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
