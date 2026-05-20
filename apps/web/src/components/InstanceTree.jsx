function TypeBadge({ type }) {
  const normalized = String(type || "").toLowerCase();
  const icon =
    normalized === "postgres" ? (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="M5 12.5V4.7c0-1.8 1.6-3.2 3.6-3.2 1.9 0 3.4 1.3 3.4 3 0 1.6-1.3 2.8-3 2.8H7.6" />
        <path d="M7.6 7.3c1.7 0 3 .8 3 2.3 0 1.7-1.4 3-3.3 3-1 0-1.9-.3-2.3-.7" />
      </svg>
    ) : normalized === "mongodb" ? (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
        <path d="M8 2.1c1.8 1.8 3.1 4 3.1 6.4 0 2.6-1.4 4.3-3.1 5.4-1.7-1.1-3.1-2.8-3.1-5.4 0-2.4 1.3-4.6 3.1-6.4Z" />
        <path d="M8 1.8v11.9" />
      </svg>
    ) : (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
        <ellipse cx="8" cy="4" rx="4.8" ry="1.8" />
        <path d="M3.2 4v5.4C3.2 10.4 5.3 12 8 12s4.8-1.6 4.8-2.6V4" />
        <path d="M3.2 6.7C3.2 7.7 5.3 9.3 8 9.3s4.8-1.6 4.8-2.6" />
      </svg>
    );

  return (
    <span className={`tree-type type-${normalized || "unknown"}`}>
      <span className="type-icon" aria-hidden="true">{icon}</span>
      <span>{String(type || "").toUpperCase()}</span>
    </span>
  );
}

function StatusBadge({ status }) {
  const isRunning = status === "running";
  const isStarting = status === "starting";
  let text = "Stopped";
  let className = "stopped";
  
  if (isRunning) {
    text = "Running";
    className = "running";
  } else if (isStarting) {
    text = "Starting";
    className = "starting";
  }
  
  return <span className={`status-pill ${className}`}>{text}</span>;
}

function Icon({ children }) {
  return <span className="tree-icon" aria-hidden="true">{children}</span>;
}

function NodeIcon({ kind }) {
  if (kind === "instance") {
    return (
      <Icon>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <rect x="2.5" y="3" width="11" height="3.2" rx="1" />
          <rect x="2.5" y="9.2" width="11" height="3.2" rx="1" />
          <path d="M5 4.6h.01M5 10.8h.01" />
        </svg>
      </Icon>
    );
  }

  if (kind === "database") {
    return (
      <Icon>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <ellipse cx="8" cy="4" rx="4.8" ry="1.8" />
          <path d="M3.2 4v5.4C3.2 10.4 5.3 12 8 12s4.8-1.6 4.8-2.6V4" />
          <path d="M3.2 6.7C3.2 7.7 5.3 9.3 8 9.3s4.8-1.6 4.8-2.6" />
        </svg>
      </Icon>
    );
  }

  if (kind === "collection") {
    return (
      <Icon>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M3 4.5h10M3 8h10M3 11.5h10" />
          <rect x="2.5" y="3" width="11" height="10" rx="1.2" />
        </svg>
      </Icon>
    );
  }

  return (
    <Icon>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
        <rect x="3" y="2.5" width="10" height="11" rx="1.2" />
        <path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3.5" />
      </svg>
    </Icon>
  );
}

function ActionIcon({ kind }) {
  const icons = {
    test: (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6.2 3.6h3.6" />
        <path d="M8 3.6v2.1" />
        <path d="M8 5.8 4.5 11.6a1.2 1.2 0 0 0 1 1.8h5a1.2 1.2 0 0 0 1-1.8L8 5.8Z" />
        <path d="M8 8.1v2.1" />
        <circle cx="8" cy="11" r=".45" fill="currentColor" stroke="none" />
      </svg>
    ),
    start: (
      <svg viewBox="0 0 16 16" fill="currentColor">
        <path d="M5 3.2v9.6L12.8 8 5 3.2Z" />
      </svg>
    ),
    stop: (
      <svg viewBox="0 0 16 16" fill="currentColor">
        <rect x="4" y="4" width="8" height="8" rx="1" />
      </svg>
    ),
    delete: (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M3.8 4.5h8.4M6.2 4.5V3.3h3.6v1.2M5 6.2v5.3M8 6.2v5.3M11 6.2v5.3" />
        <path d="M4.4 4.5l.5 8h6.2l.5-8" />
      </svg>
    ),
    copy: (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="5.2" y="3.2" width="7" height="8.6" rx="1.2" />
        <path d="M3.8 9.8H3.3c-.8 0-1.3-.5-1.3-1.3V4.6c0-.8.5-1.3 1.3-1.3h4.2c.8 0 1.3.5 1.3 1.3v.3" />
      </svg>
    ),
  };

  return <span className="action-icon" aria-hidden="true">{icons[kind]}</span>;
}

export default function InstanceTree({
  instances,
  treeState,
  selectedNode,
  onToggleInstance,
  onToggleDatabase,
  onSelectNode,
  onTest,
  onStart,
  onStop,
}) {
  return (
    <section className="panel tree-panel">
      <h2>Instances</h2>
      <ul className="tree-root">
        {instances.map((instance) => {
          const node = treeState[instance.id] || {};
          const isMongo = instance.type === "mongodb";
          const isSelected =
            selectedNode?.kind === "instance" && selectedNode.instanceId === instance.id;

          return (
            <li key={instance.id}>
              <div className={`tree-row tree-instance ${isSelected ? "selected" : ""}`}>
                <button
                  type="button"
                  className="tree-toggle"
                  onClick={() => onToggleInstance(instance.id)}
                >
                  {node.open ? "▾" : "▸"}
                </button>
                <button
                  type="button"
                  className="tree-label"
                  onClick={() => onSelectNode({ kind: "instance", instanceId: instance.id })}
                >
                  <NodeIcon kind="instance" />
                  <span className="tree-text">{instance.name}</span>
                </button>
                <TypeBadge type={instance.type} />
                <StatusBadge status={instance.docker?.status} />
              </div>

              {node.open && (
                <>
                  <div className="tree-actions">
                    <button type="button" className="btn tiny" onClick={() => onTest(instance.id)}>
                      <ActionIcon kind="test" />
                      Test
                    </button>
                    <button type="button" className="btn tiny" onClick={() => onStart(instance.id)}>
                      <ActionIcon kind="start" />
                      Start
                    </button>
                    <button type="button" className="btn tiny" onClick={() => onStop(instance.id)}>
                      <ActionIcon kind="stop" />
                      Stop
                    </button>
                  </div>

                  <ul className="tree-children">
                    {isMongo
                      ? (node.collections || []).map((collection) => {
                          const collectionSelected =
                            selectedNode?.kind === "table" &&
                            selectedNode.instanceId === instance.id &&
                            selectedNode.table === collection;

                          return (
                            <li key={collection}>
                              <button
                                type="button"
                                className={`tree-row tree-label table ${collectionSelected ? "selected" : ""}`}
                                onClick={() =>
                                  onSelectNode({
                                    kind: "table",
                                    instanceId: instance.id,
                                    database: instance.database || "",
                                    table: collection,
                                  })
                                }
                              >
                                  <NodeIcon kind="collection" />
                                <span className="tree-text">{collection}</span>
                              </button>
                            </li>
                          );
                        })
                      : (node.databases || []).map((db) => {
                          const dbSelected =
                            selectedNode?.kind === "database" &&
                            selectedNode.instanceId === instance.id &&
                            selectedNode.database === db.name;

                          return (
                            <li key={db.name}>
                              <div className={`tree-row ${dbSelected ? "selected" : ""}`}>
                                <button
                                  type="button"
                                  className="tree-toggle"
                                  onClick={() => onToggleDatabase(instance.id, db.name)}
                                >
                                  {db.open ? "▾" : "▸"}
                                </button>
                                <button
                                  type="button"
                                  className="tree-label"
                                  onClick={() =>
                                    onSelectNode({
                                      kind: "database",
                                      instanceId: instance.id,
                                      database: db.name,
                                    })
                                  }
                                >
                                  <NodeIcon kind="database" />
                                  <span className="tree-text">{db.name}</span>
                                </button>
                              </div>

                              {db.open && (
                                <ul className="tree-children">
                                  {(db.tables || []).map((table) => {
                                    const tableSelected =
                                      selectedNode?.kind === "table" &&
                                      selectedNode.instanceId === instance.id &&
                                      selectedNode.database === db.name &&
                                      selectedNode.table === table;

                                    return (
                                      <li key={table}>
                                        <button
                                          type="button"
                                          className={`tree-row tree-label table ${tableSelected ? "selected" : ""}`}
                                          onClick={() =>
                                            onSelectNode({
                                              kind: "table",
                                              instanceId: instance.id,
                                              database: db.name,
                                              table,
                                            })
                                          }
                                        >
                                          <NodeIcon kind="table" />
                                          <span className="tree-text">{table}</span>
                                        </button>
                                      </li>
                                    );
                                  })}
                                  {db.loadingTables && <li className="tree-note">Loading tables...</li>}
                                  {db.error && <li className="tree-note error">{db.error}</li>}
                                  {!db.loadingTables && !db.error && (db.tables || []).length === 0 && (
                                    <li className="tree-note">No tables found</li>
                                  )}
                                </ul>
                              )}
                            </li>
                          );
                        })}
                    {node.loading && (
                      <li className="tree-note">{isMongo ? "Loading collections..." : "Loading databases..."}</li>
                    )}
                    {node.error && <li className="tree-note error">{node.error}</li>}
                    {!node.loading && !node.error && isMongo && (node.collections || []).length === 0 && (
                      <li className="tree-note">No collections found</li>
                    )}
                    {!node.loading && !node.error && !isMongo && (node.databases || []).length === 0 && (
                      <li className="tree-note">No databases found</li>
                    )}
                  </ul>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
