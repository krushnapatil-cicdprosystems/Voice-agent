import type { Pool } from "pg";
export function search(
  db: Pool,
  text: string,
  ids: string[],
  limit: number,
  signal?: AbortSignal,
): Promise<
  Array<{
    chunk_id: string;
    document_id: string;
    physical_page: number;
    page_id: string;
    evidence: string;
    source_element_id: string;
    content_type: string;
    bounding_box: number[] | null;
  }>
>;
