import { ZodError } from 'zod';
import type { AppError } from '@ofe/contracts';

export class OperationError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
    this.name = 'OperationError';
  }
}

export function appError(error: unknown): AppError {
  if (error instanceof OperationError) return { code: error.code, message: error.message };
  if (error instanceof ZodError) {
    return {
      code: 'OFE_INPUT',
      message: error.issues.map((issue) => `${issue.path.join('.') || 'Request'}: ${issue.code === 'unrecognized_keys' ? 'Unexpected fields. Check the request format.' : issue.message}`).join('; '),
    };
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { code: 'OFE_CANCELLED', message: 'Run cancelled. No completed draft was saved.' };
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return { code: 'OFE_TIMEOUT', message: 'The request timed out. Check the endpoint and try again.' };
  }
  return {
    code: 'OFE_INTERNAL',
    message: 'The server could not complete this operation. Check its storage, database and service logs using the request ID, then retry.',
  };
}

export function logFailure(operation: string, error: unknown): void {
  const failure = appError(error);
  const category = error instanceof Error ? error.name : 'UnknownError';
  const databaseCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9]{5}$/.test(error.code) ? ` database=${error.code}` : '';
  console.error(`[${failure.code}] ${operation} failed (${category}${databaseCode}).`);
}
