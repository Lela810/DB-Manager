import { useEffect, useMemo, useState } from "react";

export default function ExplorerPanel({
  selected,
  selectedEntity,
  selectedDatabase,
  onLoadData,
  dataRows,
  onRunQuery,
  onSaveRow,
  onDeleteEntity,
}) {
  const isMongo = selected?.type === "mongodb";
  const [query, setQuery] = useState("SELECT * FROM table_name LIMIT 50;");
  const [showQueryEditor, setShowQueryEditor] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [draftRows, setDraftRows] = useState([]);
  const [baseRows, setBaseRows] = useState([]);
  const [dirtyRows, setDirtyRows] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!selected) {
      return;
    }
    setQuery(
      selected.type === "mongodb"
        ? JSON.stringify(
            {
              collection: "your_collection",
              action: "find",
              filter: {},
              limit: 50,
            },
            null,
            2,
          )
        : "SELECT * FROM table_name LIMIT 50;",
    );
    setShowQueryEditor(false);
  }, [selected?.id, selected?.type]);

  useEffect(() => {
    setEditMode(false);
    setDirtyRows({});
    setBaseRows(dataRows.map((row) => ({ ...row })));
    setDraftRows(dataRows.map((row) => ({ ...row })));
  }, [selectedEntity]);

  useEffect(() => {
    if (editMode) {
      return;
    }
    setBaseRows(dataRows.map((row) => ({ ...row })));
    setDraftRows(dataRows.map((row) => ({ ...row })));
  }, [dataRows, editMode]);

  const columns = useMemo(() => {
    if (!dataRows.length) return [];
    return Object.keys(dataRows[0]);
  }, [dataRows]);

  if (!selected) {
    return (
      <section className="panel">
        <h2>Data Explorer and Editor</h2>
        <p>Select an instance first.</p>
      </section>
    );
  }

  function updateCell(rowIndex, column, value) {
    setDraftRows((prev) =>
      prev.map((row, index) =>
        index === rowIndex ? { ...row, [column]: parseCellInput(value) } : row,
      ),
    );
    setDirtyRows((prev) => ({ ...prev, [rowIndex]: true }));
  }

  function cancelEdit() {
    setEditMode(false);
    setDirtyRows({});
    setBaseRows(dataRows.map((row) => ({ ...row })));
    setDraftRows(dataRows.map((row) => ({ ...row })));
  }

  async function saveEdit() {
    const dirtyIndexes = Object.keys(dirtyRows).map(Number);
    if (!dirtyIndexes.length || !selectedEntity) {
      setEditMode(false);
      return;
    }

    setSaving(true);
    try {
      for (const index of dirtyIndexes) {
        await onSaveRow(baseRows[index], draftRows[index], {
          reload: false,
          logSuccess: false,
        });
      }
      await onLoadData(selected.id, selectedEntity);
      setEditMode(false);
      setDirtyRows({});
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel explorer">
      <h2>Data Explorer and Editor</h2>

      <div className="toolbar">
        <button type="button" className="btn btn-primary" onClick={() => selectedEntity && onLoadData(selected.id, selectedEntity)} disabled={!selectedEntity}>
          Load Data
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setBaseRows(dataRows.map((row) => ({ ...row })));
            setDraftRows(dataRows.map((row) => ({ ...row })));
            setDirtyRows({});
            setEditMode(true);
          }}
          disabled={!selectedEntity || dataRows.length === 0 || editMode || saving}
        >
          Edit Data
        </button>
        {editMode && (
          <>
            <button type="button" className="btn btn-primary" onClick={saveEdit} disabled={saving}>
              {saving ? "Saving..." : "Save Changes"}
            </button>
            <button type="button" className="btn" onClick={cancelEdit} disabled={saving}>
              Cancel
            </button>
          </>
        )}
        <button type="button" className="btn" onClick={() => setShowQueryEditor((prev) => !prev)}>
          {showQueryEditor ? "Hide Query" : "Show Query"}
        </button>
      </div>

      {selectedEntity && <p className="explorer-caption">Viewing {isMongo ? "collection" : "table"}: <strong>{selectedEntity}</strong></p>}

      {isMongo && selectedEntity && (
        <div className="warn-box" style={{ marginBottom: "0.7rem" }}>
          <div className="section-heading">
            <strong>Collection Info</strong>
            <button
              type="button"
              className="btn danger tiny"
              onClick={() => {
                if (
                  window.confirm(
                    `Delete collection '${selectedEntity}'? This cannot be undone.`,
                  )
                ) {
                  onDeleteEntity?.(selected.id, selectedEntity, selectedDatabase);
                }
              }}
            >
              Delete Collection
            </button>
          </div>
          <p style={{ margin: "0.45rem 0 0" }}>
            Database: <strong>{selectedDatabase || selected.database || "admin"}</strong>
          </p>
          <p style={{ margin: "0.2rem 0 0" }}>
            Loaded entries: <strong>{dataRows.length}</strong>
          </p>
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(editMode ? draftRows : dataRows).map((row, index) => {
              const displayRow = draftRows[index] || row;
              return (
                <tr key={index}>
                  {columns.map((column) => (
                    <td key={column}>
                      {editMode ? (
                        <input
                          value={toCellText(displayRow[column])}
                          onChange={(e) => updateCell(index, column, e.target.value)}
                        />
                      ) : (
                        renderCell(row[column])
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showQueryEditor && (
        <>
          <label className="query-block">
            {isMongo ? "Manual Mongo Command" : "Manual Query"}
            <textarea value={query} onChange={(e) => setQuery(e.target.value)} rows={8} />
          </label>
          <button type="button" className="btn btn-primary" onClick={() => onRunQuery(selected.id, query)}>
            Run Query
          </button>
        </>
      )}
    </section>
  );
}

function renderCell(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

function toCellText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function parseCellInput(raw) {
  if (raw === "") return "";
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
