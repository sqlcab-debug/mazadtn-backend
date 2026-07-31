export type UserDocumentType =
  | "identity"
  | "proof_of_address"
  | "bank_reference"
  | "other";

export type UserDocumentStatus =
  | "pending"
  | "received"
  | "validated"
  | "rejected";

export interface DocumentV2Dto {
  id?: string;
  type: UserDocumentType;
  title: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
  storage_path?: string;
  public_url?: string;
  status?: UserDocumentStatus;
  notes?: string;
  admin_notes?: string;
}