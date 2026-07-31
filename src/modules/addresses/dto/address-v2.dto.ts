export interface AddressV2Dto {
  id?: string;
  label?: string;
  type: "home" | "billing" | "shipping";
  contact_name: string;
  phone?: string;
  address_line1: string;
  address_line2?: string;
  postal_code: string;
  city: string;
  country: string;
  is_default?: boolean;
  notes?: string;
}