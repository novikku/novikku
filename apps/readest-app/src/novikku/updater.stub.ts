// Stands in for ./updater in builds without an update check. It has the same
// exports, and nothing of the module's code.
export type OpenUpdater = (what: 'update' | 'notes' | 'window') => void;

export const checkForNvkUpdates = async (
  _isAutoCheck: boolean,
  _open: OpenUpdater,
): Promise<boolean> => false;

export const CheckResult = (_props: { failed: boolean }) => null;

export const UpdateContent = (_props: { notesOnly?: boolean }) => null;
