import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  X,
  Minus,
  Plus,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import type { Report, Citation } from "./api";
pdfjs.GlobalWorkerOptions.workerSrc = worker;
export default function Viewer({
  report,
  citation,
  close,
}: {
  report: Report;
  citation?: Citation;
  close: () => void;
}) {
  const [page, set] = useState(citation?.pdfPage ?? 1),
    [zoom, scale] = useState(1),
    [width, resize] = useState(0);
  const [x, y, right, bottom] = citation?.boundingBox ?? [];
  const [w, h] = citation?.pageSize ?? [];
  const highlight =
    page === citation?.pdfPage && w > 0 && h > 0 && right > x && bottom > y;
  const dialog = useRef<HTMLDialogElement>(null),
    frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = dialog.current!,
      area = frame.current!;
    el.showModal();
    const observer = new ResizeObserver(() =>
      resize(Math.max(180, area.clientWidth - 30)),
    );
    observer.observe(area);
    return () => {
      observer.disconnect();
      el.close();
    };
  }, []);
  useEffect(() => {
    frame.current?.scrollTo(0, 0);
  }, [page]);
  return (
    <dialog
      ref={dialog}
      aria-label="PDF source"
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <section className="reader">
        <header>
          <div>
            <strong>Annual Report {report.year}</strong>
            <small>IndianOil · Original PDF</small>
          </div>
          <button aria-label="Close viewer" onClick={close}>
            <X />
          </button>
        </header>
        <div className="toolbar">
          <button
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => set(page - 1)}
          >
            <ChevronLeft />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set(Number(new FormData(e.currentTarget).get("page")));
            }}
          >
            PDF{" "}
            <input
              type="number"
              key={page}
              aria-label="PDF page"
              name="page"
              required
              min="1"
              max={report.pages}
              defaultValue={page}
            />{" "}
            / {report.pages}
          </form>
          <button
            aria-label="Next page"
            disabled={page >= report.pages}
            onClick={() => set(page + 1)}
          >
            <ChevronRight />
          </button>
          <button
            aria-label="Zoom out"
            disabled={zoom <= 0.5}
            onClick={() => scale(zoom - 0.25)}
          >
            <Minus />
          </button>
          {zoom * 100}%
          <button
            aria-label="Zoom in"
            disabled={zoom >= 3}
            onClick={() => scale(zoom + 0.25)}
          >
            <Plus />
          </button>
        </div>
        {citation && (
          <div className="excerpt">
            <button onClick={() => set(citation.pdfPage)}>
              <RotateCcw size={14} /> Cited page {citation.pdfPage}
            </button>{" "}
            {citation.evidenceText}
          </div>
        )}
        <div ref={frame} className="pdf">
          <Document
            file={"/api/reports/" + report.id + "/pdf"}
            loading="Loading original PDF…"
            error="Unable to open the PDF. Close and retry."
          >
            {width > 0 && (
              <div
                style={{
                  position: "relative",
                  width: Math.floor(width * zoom),
                  margin: "auto",
                }}
              >
                <Page
                  pageNumber={page}
                  width={Math.floor(width * zoom)}
                  renderAnnotationLayer={false}
                  renderTextLayer={false}
                  onRenderSuccess={() => {
                    if (highlight)
                      frame.current
                        ?.querySelector(".visual-hit")
                        ?.scrollIntoView({ block: "center", inline: "center" });
                  }}
                />
                {highlight && (
                  <span
                    className="visual-hit"
                    aria-label="Cited region"
                    style={{
                      position: "absolute",
                      left: (x / w) * 100 + "%",
                      top: (y / h) * 100 + "%",
                      width: ((right - x) / w) * 100 + "%",
                      height: ((bottom - y) / h) * 100 + "%",
                      background: "#ffac172c",
                      outline: "2px solid #e4690c",
                      pointerEvents: "none",
                    }}
                  />
                )}
              </div>
            )}
          </Document>
        </div>
      </section>
    </dialog>
  );
}
