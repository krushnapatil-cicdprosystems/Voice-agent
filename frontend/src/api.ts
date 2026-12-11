export type Report = { id: string; year: string; pages: number };
export type Citation = {
  id: string;
  reportYear: string;
  documentId: string;
  pdfPage: number;
  evidenceText: string;
  boundingBox?: number[];
  pageSize?: number[];
};
export type Result = {
  answerId?: string;
  memory?: "reused" | "rechecked" | "verified" | "fresh";
  answer: string;
  citations: Citation[];
  evidenceStatus: string;
  limitations: string[];
};
export type Turn = {
  question: string;
  years: string[];
  basis: string;
  result?: Result;
  error?: string;
};
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch("/api/" + path, init);
  if (!r.ok)
    throw Error(
      r.status === 429
        ? "Too many requests. Try again in a minute."
        : r.status === 409
          ? "Select one indexed version per year on the server."
          : r.status === 504
            ? "The local model timed out. Try a narrower question."
            : "The report service is unavailable. Check the local server and try again.",
    );
  return r.json();
}
