/** The folder's only entry: outside it, name it as `@/novikku/updater`. */
(globalThis as { __nvkUpdater?: string }).__nvkUpdater = 'NVK_MODULE:updater';

export { checkForNvkUpdates, type OpenUpdater } from './check';
export { CheckResult, UpdateContent } from './UpdateContent';
