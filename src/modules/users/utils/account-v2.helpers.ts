import { ACCOUNT_POLICY, AccountStatus } from "../../../config/account-policy";
import type { RegisterBuyerV2Dto } from "../dto/register-buyer-v2.dto";
import type { UpdateProfileV2Dto } from "../dto/update-profile-v2.dto";

export function normalizeEmail(email?: string | null): string {
  return String(email || "").trim().toLowerCase();
}

export function normalizeText(value?: string | null): string {
  return String(value || "").trim();
}

export function normalizePhone(phone?: string | null): string {
  return String(phone || "").replace(/\s+/g, "").trim();
}

export function isAdultFromBirthDate(birthDate?: string | null): boolean {
  if (!birthDate) return false;
  const date = new Date(birthDate);
  if (Number.isNaN(date.getTime())) return false;

  const now = new Date();
  let age = now.getFullYear() - date.getFullYear();
  const m = now.getMonth() - date.getMonth();

  if (m < 0 || (m === 0 && now.getDate() < date.getDate())) {
    age--;
  }

  return age >= 18;
}

export function validateRegistrationPayload(input: Partial<RegisterBuyerV2Dto> & Record<string, any>): string[] {
  const errors: string[] = [];

  if (!normalizeText(input.first_name)) errors.push("Le prénom est requis.");
  if (!normalizeText(input.last_name)) errors.push("Le nom est requis.");
  if (!normalizeEmail(input.email)) errors.push("L'adresse e-mail est requise.");
  if (!normalizePhone(input.phone_mobile || input.phone)) errors.push("Le téléphone mobile est requis.");
  if (!normalizeText(input.postal_address)) errors.push("L'adresse postale permanente est requise.");
  if (!normalizeText(input.postal_code)) errors.push("Le code postal est requis.");
  if (!normalizeText(input.city)) errors.push("La ville est requise.");
  if (!normalizeText(input.country)) errors.push("Le pays est requis.");
  if (!normalizeText(input.password)) errors.push("Le mot de passe est requis.");

  if (ACCOUNT_POLICY.requireCguAcceptanceOnRegistration) {
    if (!input.accept_cgu) errors.push("L'acceptation des CGU est obligatoire.");
    if (!input.accept_privacy_policy) errors.push("L'acceptation de la politique de confidentialité est obligatoire.");
  }

  if (ACCOUNT_POLICY.requireAdultForBidding && !input.is_major_declared) {
    errors.push("La déclaration de majorité est obligatoire.");
  }

  if (input.confirm_password != null && input.password !== input.confirm_password) {
    errors.push("La confirmation du mot de passe ne correspond pas.");
  }

  return errors;
}

export function buildRegistrationPayload(input: Partial<RegisterBuyerV2Dto> & Record<string, any>) {
  return {
    civility: normalizeText(input.civility) || "Monsieur",
    first_name: normalizeText(input.first_name),
    last_name: normalizeText(input.last_name),
    email: normalizeEmail(input.email),
    phone_mobile: normalizePhone(input.phone_mobile || input.phone),
    postal_address: normalizeText(input.postal_address),
    postal_code: normalizeText(input.postal_code),
    city: normalizeText(input.city),
    country: normalizeText(input.country),
    accept_cgu: !!input.accept_cgu,
    accept_privacy_policy: !!input.accept_privacy_policy,
    is_major_declared: !!input.is_major_declared,
    role: "user",
    account_status: "active" as AccountStatus,
    cgu_accepted_at: input.accept_cgu ? new Date().toISOString() : null,
    privacy_policy_accepted_at: input.accept_privacy_policy ? new Date().toISOString() : null,
    notification_email: normalizeEmail(input.email),
    notification_postal_enabled: true,
    identity_verification_status: "not_requested",
    bank_reference_status: "not_requested",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_activity_at: new Date().toISOString(),
  };
}

export function buildProfileUpdatePayload(input: Record<string, any>): UpdateProfileV2Dto {
  const payload: UpdateProfileV2Dto = {};

  if ("civility" in input) payload.civility = normalizeText(input.civility) as any;
  if ("first_name" in input) payload.first_name = normalizeText(input.first_name);
  if ("last_name" in input) payload.last_name = normalizeText(input.last_name);
  if ("email" in input) payload.email = normalizeEmail(input.email);
  if ("phone_mobile" in input) payload.phone_mobile = normalizePhone(input.phone_mobile);
  if ("phone_landline" in input) payload.phone_landline = normalizePhone(input.phone_landline);
  if ("postal_address" in input) payload.postal_address = normalizeText(input.postal_address);
  if ("postal_code" in input) payload.postal_code = normalizeText(input.postal_code);
  if ("city" in input) payload.city = normalizeText(input.city);
  if ("country" in input) payload.country = normalizeText(input.country);
  if ("notification_email" in input) payload.notification_email = normalizeEmail(input.notification_email);
  if ("notification_postal_enabled" in input) payload.notification_postal_enabled = !!input.notification_postal_enabled;
  if ("password" in input && normalizeText(input.password)) payload.password = normalizeText(input.password);

  return payload;
}

export function shouldArchiveAccount(lastActivityAt?: string | null): boolean {
  if (!lastActivityAt) return false;
  const dt = new Date(lastActivityAt);
  if (Number.isNaN(dt.getTime())) return false;

  const limit = new Date();
  limit.setMonth(limit.getMonth() - ACCOUNT_POLICY.archiveInactiveAfterMonths);

  return dt < limit;
}