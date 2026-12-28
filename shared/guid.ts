const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Strict: anything that is not a string in this exact form is refused
export const isGuid = (value: unknown): value is string => typeof value === 'string' && GUID.test(value);
