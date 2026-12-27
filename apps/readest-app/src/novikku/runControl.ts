/**
 * One backup or restore, which can be cancelled until it writes (P0-20a). The
 * run asks before its first write; one that was cancelled never gets to write,
 * however long the step it was in takes to return.
 */
export class RunCancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

export class RunControl {
  cancelled = false;
  writing = false;

  constructor(private onWriting?: () => void) {}

  /** False once something is written: the run then goes to its end. */
  cancel(): boolean {
    if (this.writing) return false;
    this.cancelled = true;
    return true;
  }

  /** Stops a cancelled run. */
  check(): void {
    if (this.cancelled) throw new RunCancelled();
  }

  /** Called before each step that writes. */
  startWriting(): void {
    this.check();
    if (this.writing) return;
    this.writing = true;
    this.onWriting?.();
  }
}
