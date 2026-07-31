import type { DocumentV2Dto } from "../dto/document-v2.dto";

export function normalizeDocText(value?: string | null): string {
  return String(value || "").trim();
}

export function normalizeDocumentPayload(input: any): DocumentV2Dto {
  return {
    id: input?.id ? String(input.id).trim() : undefined,
    type: (input?.type || "other") as any,
    title: normalizeDocText(input?.title || input?.name || input?.label),
    file_name: normalizeDocText(input?.file_name || input?.filename),
    mime_type: normalizeDocText(input?.mime_type || input?.mimetype),
    file_size: input?.file_size ? Number(input.file_size) : undefined,
    storage_path: normalizeDocText(input?.storage_path || input?.path),
    public_url: normalizeDocText(input?.public_url || input?.url),
    status: (input?.status || "pending") as any,
    notes: normalizeDocText(input?.notes),
    admin_notes: normalizeDocText(input?.admin_notes),
  };
}

export function validateDocumentPayload(input: DocumentV2Dto): string[] {
  const errors: string[] = [];

  if (!input.type) errors.push("Le type de document est requis.");
  if (!input.title) errors.push("Le titre du document est requis.");

  return errors;
}