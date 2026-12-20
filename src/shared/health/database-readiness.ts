export interface DatabasePingPort {
  ping(): Promise<boolean>;
}

export interface DatabaseReadiness {
  check(): Promise<boolean>;
}

const DEFAULT_READINESS_TIMEOUT_MS = 1500;
const MAX_READINESS_TIMEOUT_MS = 5000;

export class DatabaseReadinessProbe implements DatabaseReadiness {
  private inFlight: Promise<boolean> | null = null;

  constructor(
    private readonly database: DatabasePingPort,
    private readonly timeoutMs = DEFAULT_READINESS_TIMEOUT_MS,
  ) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_READINESS_TIMEOUT_MS) {
      throw new RangeError('Invalid database readiness timeout');
    }
  }

  check(): Promise<boolean> {
    if (this.inFlight !== null) {
      return this.inFlight;
    }

    const operation = Promise.resolve()
      .then(() => this.database.ping())
      .catch(() => false);

    const result = new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => {
        resolve(false);
      }, this.timeoutMs);

      void operation.then((ready) => {
        clearTimeout(timeout);

        // Release the single-flight reference only when the
        // underlying database operation actually completes.
        this.inFlight = null;

        resolve(ready);
      });
    });

    this.inFlight = result;

    return result;
  }
}
