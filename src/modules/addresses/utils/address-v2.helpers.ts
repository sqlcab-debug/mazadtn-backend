import type { AddressV2Dto } from "../dto/address-v2.dto";

export function normalizeAddressText(value?: string | null): string {
  return String(value || "").trim();
}

export function normalizeAddressPayload(input: any): AddressV2Dto {
  return {
    id: input?.id ? String(input.id).trim() : undefined,
    label: normalizeAddressText(input?.label),
    type: (input?.type || "home") as "home" | "billing" | "shipping",
    contact_name: normalizeAddressText(input?.contact_name || input?.contactName || input?.full_name),
    phone: normalizeAddressText(input?.phone),
    address_line1: normalizeAddressText(input?.address_line1 || input?.address1 || input?.adresse),
    address_line2: normalizeAddressText(input?.address_line2 || input?.address2),
    postal_code: normalizeAddressText(input?.postal_code || input?.zip_code || input?.code_postal),
    city: normalizeAddressText(input?.city || input?.ville),
    country: normalizeAddressText(input?.country || input?.pays || "Tunisie"),
    is_default: !!input?.is_default,
    notes: normalizeAddressText(input?.notes),
  };
}

export function validateAddressPayload(input: AddressV2Dto): string[] {
  const errors: string[] = [];

  if (!input.type) errors.push("Le type d'adresse est requis.");
  if (!input.contact_name) errors.push("Le nom du contact est requis.");
  if (!input.address_line1) errors.push("L'adresse est requise.");
  if (!input.postal_code) errors.push("Le code postal est requis.");
  if (!input.city) errors.push("La ville est requise.");
  if (!input.country) errors.push("Le pays est requis.");

  return errors;
}