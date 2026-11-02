import { ZodError } from 'zod';
import type { AppError } from '../src/shared/contracts';

export class OperationError extends Error {
  constructor(readonly code: string, message: string) {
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
    message: 'The operation could not be completed. Check available disk space and profile permissions, then restart the app.',
  };
}

export function logFailure(operation: string, error: unknown): void {
  const failure = appError(error);
  const category = error instanceof Error ? error.name : 'UnknownError';
  console.error(`[${failure.code}] ${operation} failed (${category}).`);
}
