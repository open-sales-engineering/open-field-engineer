import type { Result } from './shared/contracts';

export async function desktopRequest<T>(operation: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await operation();
  } catch {
    console.error('[OFE_BRIDGE] The desktop connection failed.');
    return { ok: false, error: { code: 'OFE_BRIDGE', message: 'The desktop connection was interrupted. Restart the app before retrying.' } };
  }
}

export function today(): string {
  const value = new Date();
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

export function dateLabel(value: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${value.slice(0, 10)}T12:00:00`));
}

export function money(value: number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
}

export function formText(form: FormData, name: string): string {
  const value = form.get(name);
  if (value === null) return '';
  if (typeof value !== 'string') throw new Error('A text field contained an unsupported value.');
  return value;
}
