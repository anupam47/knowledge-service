import { AppError } from '../../shared/errors/app-error.js';

export interface AuthAdmissionStats {
  inFlight: number;
  maxInFlight: number;
}

export class AuthAdmission {
  private inFlight = 0;

  constructor(private readonly maxInFlight: number) {
    if (!Number.isSafeInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > 128) {
      throw new RangeError('Invalid authentication concurrency limit');
    }
  }

  getStats(): AuthAdmissionStats {
    return {
      inFlight: this.inFlight,
      maxInFlight: this.maxInFlight,
    };
  }

  async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.inFlight >= this.maxInFlight) {
      throw new AppError('AUTH_SERVICE_BUSY', 503, 'Authentication service is temporarily busy');
    }

    this.inFlight += 1;

    try {
      return await operation();
    } finally {
      this.inFlight -= 1;
    }
  }
}
