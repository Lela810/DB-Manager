import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api/client";
import ExplorerPanel from "./components/ExplorerPanel";
import InstanceForm from "./components/InstanceForm";
import InstanceSettingsPanel from "./components/InstanceSettingsPanel";
import InstanceTree from "./components/InstanceTree";

function nowLabel() {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

function isRunning(instance) {
  return instance?.docker?.status === "running";
}

function isMongo(instance) {
  return instance?.type === "mongodb";
}

function buildConnectionDetails(instance) {
  const host = instance?.dockerManaged ? "localhost" : instance?.host || "localhost";
  const port = String(instance?.hostPort || instance?.port || "");
  const database = instance?.database || "";
  const user = instance?.user || "";
  const password = instance?.hasPassword ? "<configured>" : "";

  if (instance?.type === "postgres") {
    return [
      `Name: ${instance?.name || ""}`,
      `Type: PostgreSQL`,
      `Host: ${host}`,
      `Port: ${port}`,
      `Database: ${database}`,
      `User: ${user}`,
      `Password: ${password}`,
      `URI: postgresql://${user}:${password}@${host}:${port}/${database}`,
    ].join("\n");
  }

  if (instance?.type === "mongodb") {
    return [
      `Name: ${instance?.name || ""}`,
      `Type: MongoDB`,
      `Host: ${host}`,
      `Port: ${port}`,
      `Database: ${database || "admin"}`,
      `User: ${user}`,
      `Password: ${password}`,
      `URI: mongodb://${user}:${password}@${host}:${port}/${database || "admin"}?authSource=admin`,
    ].join("\n");
  }

  return [
    `Name: ${instance?.name || ""}`,
    `Type: MariaDB`,
    `Host: ${host}`,
    `Port: ${port}`,
    `Database: ${database}`,
    `User: ${user}`,
    `Password: ${password}`,
    `URI: mysql://${user}:${password}@${host}:${port}/${database}`,
  ].join("\n");
}

async function copyText(text) {
  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const input = document.createElement("textarea");
  input.value = text;
  input.setAttribute("readonly", "true");
  input.style.position = "absolute";
  input.style.left = "-9999px";
  document.body.appendChild(input);
  input.select();
  document.execCommand("copy");
  document.body.removeChild(input);
}

function quoteSqlIdentifier(type, identifier) {
  const value = String(identifier || "");
  if (type === "postgres") {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return `\`${value.replace(/`/g, "``")}\``;
}

function sqlPlaceholder(type, index) {
  return type === "postgres" ? `$${index}` : "?";
}

function buildSqlUpdate(instance, database, entity, originalRow, updatedRow) {
  const type = instance?.type;
  const columns = Object.keys(updatedRow || {});
  if (!columns.length) {
    throw new Error("No columns available to update.");
  }

  const tableName =
    type === "mariadb" && database
      ? `${quoteSqlIdentifier(type, database)}.${quoteSqlIdentifier(type, entity)}`
      : quoteSqlIdentifier(type, entity);

  let paramIndex = 1;
  const setParams = [];
  const setSql = columns
    .map((column) => {
      const placeholder = sqlPlaceholder(type, paramIndex++);
      setParams.push(updatedRow[column]);
      return `${quoteSqlIdentifier(type, column)} = ${placeholder}`;
    })
    .join(", ");

  const hasStableId = Object.prototype.hasOwnProperty.call(originalRow, "id");
  const matchColumns = hasStableId ? ["id"] : Object.keys(originalRow || {});
  if (!matchColumns.length) {
    throw new Error("Inline edit requires at least one column to identify the original row.");
  }

  const whereParams = [];
  const whereSql = matchColumns
    .map((column) => {
      const placeholder = sqlPlaceholder(type, paramIndex++);
      whereParams.push(originalRow[column]);
      const name = quoteSqlIdentifier(type, column);
      return type === "postgres"
        ? `${name} IS NOT DISTINCT FROM ${placeholder}`
        : `${name} <=> ${placeholder}`;
    })
    .join(" AND ");

  if (type === "postgres" && !hasStableId) {
    return {
      sql: `UPDATE ${tableName} SET ${setSql} WHERE ctid IN (SELECT ctid FROM ${tableName} WHERE ${whereSql} LIMIT 1)`,
      params: [...setParams, ...whereParams],
    };
  }

  const limitSql = type === "mariadb" ? " LIMIT 1" : "";
  return {
    sql: `UPDATE ${tableName} SET ${setSql} WHERE ${whereSql}${limitSql}`,
    params: [...setParams, ...whereParams],
  };
}

export default function App() {
  const [instances, setInstances] = useState([]);
  const [selectedNode, setSelectedNode] = useState(null);
  const [treeState, setTreeState] = useState({});
  const [entities, setEntities] = useState([]);
  const [activeEntity, setActiveEntity] = useState("");
  const [activeDatabase, setActiveDatabase] = useState("");
  const [dataRows, setDataRows] = useState([]);
  const [instanceMetrics, setInstanceMetrics] = useState(null);
  const [logEntries, setLogEntries] = useState([{ ts: nowLabel(), level: "info", message: "Ready" }]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [showExplorer, setShowExplorer] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const consolePanelRef = useRef(null);

  const selectedInstance = useMemo(() => {
    if (!selectedNode?.instanceId) {
      return null;
    }
    return instances.find((item) => item.id === selectedNode.instanceId) || null;
  }, [instances, selectedNode]);

  const appendLog = useCallback((message, level = "info") => {
    setLogEntries((prev) => [...prev, { ts: nowLabel(), level, message }]);
  }, []);

  useEffect(() => {
    if (!consolePanelRef.current) return;
    consolePanelRef.current.scrollTop = consolePanelRef.current.scrollHeight;
  }, [logEntries]);

  const loadInstances = useCallback(async () => {
    const list = await api.getInstances();
    const safeList = Array.isArray(list) ? list : [];
    setInstances(safeList);

    setTreeState((prev) => {
      const next = {};
      for (const item of safeList) {
        next[item.id] = prev[item.id] || {
          open: false,
          loading: false,
          error: "",
          databases: [],
          collections: [],
        };
      }
      return next;
    });

    if (!safeList.length) {
      setSelectedNode(null);
      return;
    }

    if (!selectedNode?.instanceId) {
      setSelectedNode({ kind: "instance", instanceId: safeList[0].id });
      setShowExplorer(false);
      return;
    }

    if (!safeList.some((item) => item.id === selectedNode.instanceId)) {
      setSelectedNode({ kind: "instance", instanceId: safeList[0].id });
      setShowExplorer(false);
    }
  }, [selectedNode]);

  useEffect(() => {
    loadInstances().catch((error) => {
      appendLog(error.message, "error");
    });
  }, [appendLog, loadInstances]);

  useEffect(() => {
    if (!selectedInstance || !isRunning(selectedInstance)) {
      setInstanceMetrics(null);
      return;
    }

    api
      .getInstanceMetrics(selectedInstance.id)
      .then(setInstanceMetrics)
      .catch(() => setInstanceMetrics(null));
  }, [selectedInstance]);

  const loadDatabases = useCallback(
    async (instanceId) => {
      const instance = instances.find((item) => item.id === instanceId);
      if (!isRunning(instance)) {
        setTreeState((prev) => ({
          ...prev,
          [instanceId]: {
            ...(prev[instanceId] || {}),
            loading: false,
            error: "",
            databases: prev[instanceId]?.databases || [],
          },
        }));
        return;
      }

      setTreeState((prev) => ({
        ...prev,
        [instanceId]: {
          ...(prev[instanceId] || {}),
          loading: true,
          error: "",
        },
      }));

      try {
        if (isMongo(instance)) {
          const out = await api.getEntitiesInDatabase(instanceId, instance?.database || "");
          const collections = Array.isArray(out?.entities) ? out.entities : [];
          setTreeState((prev) => ({
            ...prev,
            [instanceId]: {
              ...(prev[instanceId] || {}),
              loading: false,
              databases: [],
              collections,
            },
          }));
          return;
        }

        const out = await api.getDatabases(instanceId);
        const dbs = Array.isArray(out?.databases) ? out.databases : [];
        setTreeState((prev) => ({
          ...prev,
          [instanceId]: {
            ...(prev[instanceId] || {}),
            loading: false,
            collections: [],
            databases: dbs.map((name) => {
              const old = (prev[instanceId]?.databases || []).find((item) => item.name === name);
              return {
                name,
                open: old?.open || false,
                loadingTables: false,
                tables: old?.tables || [],
                error: "",
              };
            }),
          },
        }));
      } catch {
        setTreeState((prev) => ({
          ...prev,
          [instanceId]: {
            ...(prev[instanceId] || {}),
            loading: false,
            error: "",
          },
        }));
      }
    },
    [instances],
  );

  const loadTables = useCallback(
    async (instanceId, database) => {
      const instance = instances.find((item) => item.id === instanceId);
      if (!isRunning(instance)) {
        return;
      }

      setTreeState((prev) => ({
        ...prev,
        [instanceId]: {
          ...(prev[instanceId] || {}),
          databases: (prev[instanceId]?.databases || []).map((db) =>
            db.name === database
              ? {
                  ...db,
                  loadingTables: true,
                  error: "",
                }
              : db,
          ),
        },
      }));

      try {
        const out = await api.getEntitiesInDatabase(instanceId, database);
        const tables = Array.isArray(out?.entities) ? out.entities : [];
        setTreeState((prev) => ({
          ...prev,
          [instanceId]: {
            ...(prev[instanceId] || {}),
            databases: (prev[instanceId]?.databases || []).map((db) =>
              db.name === database
                ? {
                    ...db,
                    loadingTables: false,
                    tables,
                    error: "",
                  }
                : db,
            ),
          },
        }));
      } catch {
        setTreeState((prev) => ({
          ...prev,
          [instanceId]: {
            ...(prev[instanceId] || {}),
            databases: (prev[instanceId]?.databases || []).map((db) =>
              db.name === database
                ? {
                    ...db,
                    loadingTables: false,
                    error: "",
                  }
                : db,
            ),
          },
        }));
      }
    },
    [instances],
  );

  async function createInstance(payload) {
    try {
      setCreateBusy(true);
      appendLog(
        "Creating instance. If this DB image is pulled for the first time, this can take up to a minute.",
        "info",
      );
      const created = await api.createInstance({ ...payload, dockerManaged: true });
      if (payload.type === "mongodb" && payload.collection && created?.id) {
        await api.createTable(
          created.id,
          created.database || payload.database || "demoapp",
          payload.collection,
        );
      }
      appendLog("Instance created and container started.", "success");
      setCreateOpen(false);
      await loadInstances();
    } catch (error) {
      appendLog(error.message, "error");
    } finally {
      setCreateBusy(false);
    }
  }

  async function saveInstanceSettings(id, payload) {
    try {
      setSaveBusy(true);
      if (!id) {
        throw new Error("Instance not found.");
      }
      const response = await api.updateInstance(id, payload);
      const warning = response?.warning;
      if (warning) {
        appendLog(`Warning: ${warning}`, "warning");
      } else {
        appendLog("Settings saved.", "success");
      }
      await loadInstances();
    } catch (error) {
      appendLog(error.message, "error");
    } finally {
      setSaveBusy(false);
    }
  }

  async function removeInstance(id) {
    try {
      await api.deleteInstance(id);
      appendLog("Instance deleted.", "success");
      await loadInstances();
    } catch (error) {
      appendLog(error.message, "error");
    }
  }

  async function testInstance(id) {
    try {
      await api.testInstance(id);
      appendLog("Connection test successful.", "success");
    } catch (error) {
      appendLog(error.message, "error");
    }
  }

  async function startInstance(id) {
    try {
      await api.startInstance(id);
      appendLog("Container started.", "success");
      await loadInstances();
    } catch (error) {
      appendLog(error.message, "error");
    }
  }

  async function stopInstance(id) {
    try {
      await api.stopInstance(id);
      appendLog("Container stopped.", "success");
      await loadInstances();
    } catch (error) {
      appendLog(error.message, "error");
    }
  }

  async function loadData(instanceId, entity, database = "", { silent = false } = {}) {
    try {
      const result = await api.getEntityData(instanceId, entity, 100, 0, database);
      setDataRows(result.rows || []);
      if (!silent) {
        appendLog(`${result.count ?? 0} rows loaded.`, "info");
      }
    } catch (error) {
      appendLog(error.message, "error");
    }
  }

  async function runQuery(instanceId, query) {
    try {
      const result = await api.runQuery(instanceId, query);
      if (result.rows) {
        setDataRows(result.rows);
      }
      appendLog("Query executed.", "success");
      if (isRunning(selectedInstance)) {
        const metrics = await api.getInstanceMetrics(instanceId);
        setInstanceMetrics(metrics);
      }
    } catch (error) {
      appendLog(error.message, "error");
    }
  }

  async function saveRow(originalRow, updatedRow, options = {}) {
    const { reload = true, logSuccess = true } = options;
    if (!selectedInstance || !activeEntity) return;
    try {
      if (selectedInstance.type === "mongodb") {
        const id = originalRow._id;
        const nextDoc = { ...updatedRow };
        delete nextDoc._id;
        const query = {
          collection: activeEntity,
          action: "update",
          filter: { _id: id },
          update: { $set: nextDoc },
        };
        await api.runQuery(selectedInstance.id, JSON.stringify(query));
      } else {
        const { sql, params } = buildSqlUpdate(
          selectedInstance,
          activeDatabase,
          activeEntity,
          originalRow,
          updatedRow,
        );
        await api.runQuery(selectedInstance.id, sql, params);
      }

      if (logSuccess) {
        appendLog("Row updated.", "success");
      }
      if (reload) {
        await loadData(selectedInstance.id, activeEntity, activeDatabase);
      }
    } catch (error) {
      appendLog(error.message, "error");
      throw error;
    }
  }

  const handleToggleInstance = useCallback(
    async (instanceId) => {
      const node = treeState[instanceId] || { open: false, databases: [] };
      const willOpen = !node.open;
      const instance = instances.find((item) => item.id === instanceId);
      setTreeState((prev) => ({
        ...prev,
        [instanceId]: {
          ...(prev[instanceId] || {}),
          open: willOpen,
          error: "",
        },
      }));

      const hasLoadedChildren = isMongo(instance)
        ? (node.collections || []).length > 0
        : (node.databases || []).length > 0;

      if (willOpen && !hasLoadedChildren && !node.loading) {
        await loadDatabases(instanceId);
      }
    },
    [instances, loadDatabases, treeState],
  );

  const handleToggleDatabase = useCallback(
    async (instanceId, database) => {
      const instanceNode = treeState[instanceId] || { databases: [] };
      const dbNode = (instanceNode.databases || []).find((db) => db.name === database);
      const nextOpen = !dbNode?.open;

      setTreeState((prev) => ({
        ...prev,
        [instanceId]: {
          ...(prev[instanceId] || {}),
          databases: (prev[instanceId]?.databases || []).map((db) =>
            db.name === database ? { ...db, open: nextOpen } : db,
          ),
        },
      }));

      if (nextOpen && dbNode && !dbNode.tables?.length && !dbNode.loadingTables) {
        await loadTables(instanceId, database);
      }
    },
    [loadTables, treeState],
  );

  const handleSelectNode = useCallback(
    async (node) => {
      setSelectedNode(node);
      if (node.kind === "instance") {
        setEntities([]);
        setActiveEntity("");
        setDataRows([]);
        setActiveDatabase("");
        setShowExplorer(false);
        return;
      }

      if (node.kind === "database") {
        setEntities([]);
        setActiveEntity("");
        setDataRows([]);
        setActiveDatabase(node.database);
        setShowExplorer(false); // Show settings for database
        return;
      }

      if (node.kind === "table") {
        setShowExplorer(true);
        setActiveDatabase(node.database);
        setActiveEntity(node.table);
        setEntities((prev) => (prev.includes(node.table) ? prev : [node.table, ...prev]));
        await loadData(node.instanceId, node.table, node.database);
      }
    },
    [instances],
  );

  const refreshAll = useCallback(async ({ silent = false } = {}) => {
    try {
      await loadInstances();

      const refreshPromises = [];
      for (const [instanceId, nodeState] of Object.entries(treeState)) {
        if (nodeState.open) {
          refreshPromises.push(loadDatabases(instanceId));

          if (nodeState.databases && Array.isArray(nodeState.databases)) {
            for (const db of nodeState.databases) {
              if (db.open) {
                refreshPromises.push(loadTables(instanceId, db.name));
              }
            }
          }
        }
      }
      
      if (refreshPromises.length > 0) {
        await Promise.all(refreshPromises);
      }

      if (selectedNode?.kind === "table" && selectedInstance && activeEntity) {
        await loadData(selectedInstance.id, activeEntity, activeDatabase, { silent: true });
      }

      if (!silent) {
        appendLog("View refreshed.", "success");
      }
    } catch (error) {
      appendLog(error.message, "error");
    }
  }, [activeDatabase, activeEntity, appendLog, loadDatabases, loadData, loadInstances, loadTables, selectedInstance, selectedNode, treeState]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      refreshAll({ silent: true });
    }, 5000);

    return () => window.clearInterval(timer);
  }, [refreshAll]);

  async function createDatabaseOrCollection() {
    if (!selectedInstance) {
      appendLog("Select an instance first.", "warning");
      return;
    }
    if (!isRunning(selectedInstance)) {
      appendLog("Instance is stopped. Cannot create a database.", "warning");
      return;
    }

    const isMongo_ = isMongo(selectedInstance);
    const targetDatabase = selectedNode?.database || activeDatabase || selectedInstance.database || "";
    const label = isMongo_ ? "collection" : "database";
    const name = window.prompt(`New ${label} name:`);
    if (!name) return;

    try {
      if (isMongo_) {
        await api.createTable(selectedInstance.id, targetDatabase, name);
      } else {
        await api.createDatabase(selectedInstance.id, name);
      }
      appendLog(`${label} '${name}' created.`, "success");
      await loadDatabases(selectedInstance.id);
    } catch (error) {
      appendLog(error.message, "error");
    }
  }

  const createEntityLabel =
    isMongo(selectedInstance) ? "Collection" : "Database";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <h1>DB Manager</h1>
          <p>Manage instances and data objects in one place</p>
        </div>
        <div className="top-actions toolbar">
          <button type="button" className="btn" onClick={refreshAll}>
            Refresh
          </button>
          <button type="button" className="btn btn-primary" onClick={() => createDatabaseOrCollection()}>
            New {createEntityLabel}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            New Instance
          </button>
        </div>
      </header>

      <main className="workspace-grid">
        <aside className="sidebar">
          <InstanceTree
            instances={instances}
            treeState={treeState}
            selectedNode={selectedNode}
            onToggleInstance={handleToggleInstance}
            onToggleDatabase={handleToggleDatabase}
            onSelectNode={handleSelectNode}
            onTest={testInstance}
            onStart={startInstance}
            onStop={stopInstance}
          />
        </aside>

        <section className="center-pane">
          {selectedNode?.kind === "instance" ? (
            <InstanceSettingsPanel instance={selectedInstance} onSave={saveInstanceSettings} busy={saveBusy} database="" instanceMetrics={instanceMetrics} onDelete={removeInstance} />
          ) : selectedNode?.kind === "database" ? (
            <InstanceSettingsPanel instance={selectedInstance} onSave={saveInstanceSettings} busy={saveBusy} database={selectedNode.database} instanceMetrics={instanceMetrics} onDelete={removeInstance} />
          ) : (
            <ExplorerPanel
              selected={selectedInstance}
              selectedEntity={activeEntity}
              onLoadData={(id, entity) => loadData(id, entity, activeDatabase)}
              dataRows={dataRows}
              onRunQuery={runQuery}
              onSaveRow={saveRow}
            />
          )}
        </section>
      </main>

      <section className="console-panel panel" ref={consolePanelRef}>
        <h2>Console</h2>
        <div className="console-log">
          {logEntries.map((entry, index) => (
            <div key={`${entry.ts}-${index}`} className={`console-line ${entry.level}`}>
              <span className="ts">[{entry.ts}]</span>
              <span>{entry.message}</span>
            </div>
          ))}
        </div>
      </section>

      {createOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true">
          <div className="modal-card">
            <InstanceForm selected={null} onSave={createInstance} onCancel={() => setCreateOpen(false)} busy={createBusy} />
          </div>
        </div>
      )}
    </div>
  );
}
