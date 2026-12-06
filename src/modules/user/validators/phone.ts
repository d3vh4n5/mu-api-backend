import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { ValidationOptions, registerDecorator } from 'class-validator';

/**
 * Tipos que sirven para WhatsApp. FIXED_LINE_OR_MOBILE: países donde no se
 * distingue (EE. UU., Canadá...). Sin tipo: la metadata no lo sabe.
 */
const MOBILE_TYPES = new Set([undefined, 'MOBILE', 'FIXED_LINE_OR_MOBILE']);

/**
 * Celular en formato internacional E.164 (+5491112345678).
 * Acepta espacios, guiones y paréntesis al escribirlo; se guarda sin ellos.
 * Devuelve null si no es un celular válido (las líneas fijas no sirven
 * para WhatsApp: en Argentina falta el 9 después del +54).
 * Usa la metadata completa ("max") para validar el número de verdad.
 */
export function normalizePhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw.startsWith('+')) return null;
  const phone = parsePhoneNumberFromString(raw);
  if (!phone?.isValid() || !MOBILE_TYPES.has(phone.getType())) return null;
  return phone.number;
}

export function IsInternationalPhone(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isInternationalPhone',
      target: object.constructor,
      propertyName,
      options: {
        message:
          'Ingresá un celular válido con código de país (ej: +54 9 11 2345-6789)',
        ...options,
      },
      validator: {
        validate: (value: unknown) => normalizePhone(value) !== null,
      },
    });
}
