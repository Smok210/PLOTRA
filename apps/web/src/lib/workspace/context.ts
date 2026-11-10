import { getContext, setContext } from 'svelte';
import type { WorkspaceStore } from './store.svelte';

const KEY = Symbol('workspace');
export const setWorkspace = (ws: WorkspaceStore) => setContext(KEY, ws);
export const getWorkspace = () => getContext<WorkspaceStore>(KEY);
