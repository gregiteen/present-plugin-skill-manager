/** Core's synchronous mesh binding reads a cache that starts empty in a new CLI process. */
export async function readSelectedNodeIdentity(mesh, load, warmMeshStatus) {
  if (warmMeshStatus) {
    await warmMeshStatus();
    return mesh.getMeshSelf();
  }
  const current = mesh.getMeshSelf();
  if (current?.hostname) return current;
  const { loadPluginModule } = await load('plugin-runtime.mjs');
  const owner = await loadPluginModule('mesh', 'mesh');
  if (typeof owner?.ensureMeshStatus !== 'function') {
    throw new Error('Mesh plugin does not expose ensureMeshStatus; update the mesh plugin');
  }
  await owner.ensureMeshStatus();
  return mesh.getMeshSelf();
}
