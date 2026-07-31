export interface AdminAccountStatusV2Dto {
  account_status: "active" | "suspended" | "archived" | "disabled" | "pending_verification";
  suspension_reason?: string | null;
  identity_verification_status?: "not_requested" | "requested" | "received" | "validated" | "rejected";
  bank_reference_status?: "not_requested" | "requested" | "received" | "validated" | "rejected";
  request_identity_documents?: boolean;
  request_bank_references?: boolean;
}