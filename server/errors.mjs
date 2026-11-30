export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}
export function ensure(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}
export function object(value, keys) {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 400, 'Ожидается объект JSON');
  ensure(
    Object.keys(value).every((key) => keys.includes(key)),
    400,
    'Неизвестные поля запроса',
  );
  return value;
}
export function integer(value, min, max) {
  ensure(
    Number.isSafeInteger(value) && value >= min && value <= max,
    400,
    'Некорректное числовое значение',
  );
  return value;
}
