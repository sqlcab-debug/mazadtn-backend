export interface UpdateProfileV2Dto {
  civility?: "Monsieur" | "Madame";
  first_name?: string;
  last_name?: string;
  email?: string;
  phone_mobile?: string;
  phone_landline?: string;
  postal_address?: string;
  postal_code?: string;
  city?: string;
  country?: string;
  notification_email?: string;
  notification_postal_enabled?: boolean;
  password?: string;
}