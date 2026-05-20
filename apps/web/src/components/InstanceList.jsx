export default function InstanceList({
  instances,
  selectedId,
  onSelect,
  onDelete,
  onTest,
  onStart,
  onStop,
}) {
  return (
    <section className="panel">
      <h2>Instances</h2>
      <ul className="instance-list">
        {instances.map((instance) => (
          <li key={instance.id} className={selectedId === instance.id ? "active" : ""}>
            <button type="button" onClick={() => onSelect(instance)}>
              <strong>{instance.name}</strong>
              <span>
                {instance.type}
                {instance.dockerManaged && instance.docker?.status
                  ? ` | ${instance.docker.status}`
                  : ""}
              </span>
            </button>
            <div className="inline-actions">
              <button type="button" className="btn tiny" onClick={() => onTest(instance.id)}>
                Test
              </button>
              {instance.dockerManaged && (
                <>
                  <button type="button" className="btn tiny" onClick={() => onStart(instance.id)}>
                    Start
                  </button>
                  <button type="button" className="btn tiny" onClick={() => onStop(instance.id)}>
                    Stop
                  </button>
                </>
              )}
              <button type="button" className="btn tiny danger" onClick={() => onDelete(instance.id)}>
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
