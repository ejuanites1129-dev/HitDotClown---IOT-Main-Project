export const OPERATOR_KEY = 'hit-dot-clown-operator-pin-v1';
export const validPin = (pin) => /^\d{4,12}$/.test(pin);
async function digest(value) {
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
export async function createPinRecord(pin) {
  if (!validPin(pin)) throw new Error('Choose a PIN of 4 to 12 digits.');
  const salt = globalThis.crypto.randomUUID();
  return { salt, hash: await digest(salt + ':' + pin) };
}
export async function verifyPin(pin, record) {
  return validPin(pin) && typeof record?.salt === 'string' && typeof record?.hash === 'string'
    && await digest(record.salt + ':' + pin) === record.hash;
}
