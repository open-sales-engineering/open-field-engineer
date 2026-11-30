import type { Result } from '@ofe/contracts';

export async function clientRequest<T>(operation: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await operation();
  } catch {
    console.error('[OFE_CLIENT] The client operation failed.');
    return { ok: false, error: { code: 'OFE_CLIENT', message: 'The client operation was interrupted. Check the server connection and reload before retrying.' } };
  }
}

export function today(offsetDays = 0): string {
  const value = new Date();
  value.setDate(value.getDate() + offsetDays);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

export function dateLabel(value: string): string {
  if(!value)return'Not scheduled';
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
