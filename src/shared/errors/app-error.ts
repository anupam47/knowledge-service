export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotFoundError extends AppError {
  constructor() {
    super('NOT_FOUND', 404, 'Route not found');
    this.name = 'NotFoundError';
  }
}
