export const ACCOUNT_POLICY = {
  requireValidEmail: true,
  requireExactPersonalInfo: true,
  requirePermanentPostalAddress: true,
  requirePhone: true,
  singleAccountPerIdentity: true,
  duplicateHandlingMode: "suspend_if_confirmed",
  requireCguAcceptanceOnRegistration: true,
  requireCguAndSaleTermsBeforeBidding: true,
  requireAdultForBidding: true,
  adminMayRequestIdentityDocuments: true,
  adminMayRequestBankReferences: true,
  archiveInactiveAfterMonths: 12,
  importantNotificationsUseDeclaredAddressAndEmail: true,
} as const;

export type AccountStatus =
  | "active"
  | "suspended"
  | "archived"
  | "disabled"
  | "pending_verification";

export type IdentityVerificationStatus =
  | "not_requested"
  | "requested"
  | "received"
  | "validated"
  | "rejected";

export type BankReferenceStatus =
  | "not_requested"
  | "requested"
  | "received"
  | "validated"
  | "rejected";