import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { create } from "zustand";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  FileText,
  Layers,
  LoaderCircle,
  MessageSquare,
  PanelLeft,
  Plus,
  Square,
  SquarePen,
  X,
  ShieldCheck,
  Library,
  SlidersHorizontal,
} from "lucide-react";
import { api, type Report, type Citation, type Result, type Turn } from "./api";
import "@fontsource-variable/inter/index.css";
import { Feedback } from "./Feedback";
import "./style.css";
import scene from "./refinery.svg";
const Viewer = lazy(() => import("./Viewer"));
type Chat = { id: string; turns: Turn[] };
const useHistory = create<{ chats: Chat[]; save: (chat: Chat) => void }>(
  (set) => ({
    chats: [],
    save: (chat) =>
      set((state) => ({
        chats: [chat, ...state.chats.filter((c) => c.id !== chat.id)].slice(
          0,
          30,
        ),
      })),
  }),
);
const bases = ["all", "standalone", "consolidated"];
function App() {
  const { chats, save } = useHistory();
  const [active, select] = useState(""),
    [reports, list] = useState<Report[]>([]),
    [years, choose] = useState<string[]>([]),
    [basis, filter] = useState("all");
  const [question, edit] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [ready, loaded] = useState(false);
  const [viewer, open] = useState<{ report: Report; citation?: Citation }>(),
    [help, showHelp] = useState(false);
  const [side, toggle] = useState(!matchMedia("(max-width: 800px)").matches);
  const input = useRef<HTMLTextAreaElement>(null),
    end = useRef<HTMLDivElement>(null),
    request = useRef<AbortController | null>(null);
  const turns = chats.find((c) => c.id === active)?.turns ?? [];
  function load() {
    fail("");
    loaded(false);
    api<Report[]>("reports")
      .then((rows) => {
        list(rows);
        choose(rows.slice(0, 3).map((r) => r.year));
        if (!rows.length) fail("No indexed reports are available.");
      })
      .catch((e) => fail(e.message))
      .finally(() => loaded(true));
  }
  useEffect(() => {
    load();
    const mq = matchMedia("(max-width: 800px)");
    const change = () => toggle(!mq.matches);
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns.length, busy, active]);
  function switchTo(id = "") {
    select(id);
    edit("");
    if (innerWidth <= 800) toggle(false);
    input.current?.focus();
  }
  async function send() {
    if (!question.trim() || busy) return;
    const id = active || crypto.randomUUID(),
      turn: Turn = { question: question.trim(), years, basis };
    const commit = (patch: Partial<Turn>) =>
      save({ id, turns: [...turns, { ...turn, ...patch }] });
    const controller = new AbortController();
    request.current = controller;
    select(id);
    commit({});
    wait(true);
    edit("");
    try {
      const result = await api<Result>("chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: turn.question,
          previousQuestion: turns.at(-1)?.question,
          financialYears: years,
          reportingBasis: basis,
        }),
        signal: controller.signal,
      });
      commit({ result });
    } catch (e) {
      commit({
        error: controller.signal.aborted
          ? "Stopped by you."
          : e instanceof Error
            ? e.message
            : "Unable to reach the server.",
      });
    } finally {
      wait(false);
      request.current = null;
      input.current?.focus();
    }
  }
  const all = years.length === reports.length;
  const scope = all
    ? "All reports"
    : years.length === 1
      ? "FY " + years[0]
      : years.length + " reports";
  return (
    <div
      className="layout"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          showHelp(false);
          if (innerWidth <= 800) toggle(false);
        }
      }}
    >
      {side && (
        <>
          <button
            className="backdrop"
            aria-label="Dismiss menu"
            onClick={() => toggle(false)}
          />
          <aside>
            <div className="brand">
              <span className="logo">
                <span>इंडियनऑयल</span>
              </span>
              <div>
                IndianOil<small>Report Copilot</small>
              </div>
              <button
                className="mobile"
                aria-label="Close menu"
                onClick={() => toggle(false)}
              >
                <X />
              </button>
            </div>
            <button className="new" onClick={() => switchTo()}>
              <SquarePen /> New chat <Plus />
            </button>
            <div className="section">
              <h3>Report selection</h3>
              <button
                onClick={() =>
                  choose(all ? [] : reports.slice(0, 3).map((r) => r.year))
                }
              >
                {all ? "Clear" : "Select all"}
              </button>
            </div>
            {reports.map((r) => (
              <label className="choice" key={r.id}>
                <input
                  type="checkbox"
                  checked={years.includes(r.year)}
                  disabled={!years.includes(r.year) && years.length >= 3}
                  onChange={(e) =>
                    choose(
                      e.target.checked
                        ? [...years, r.year]
                        : years.filter((y) => y !== r.year),
                    )
                  }
                />
                <span>
                  <Check />
                </span>
                FY {r.year}
                <small>{r.pages} pages</small>
              </label>
            ))}
            {reports.length > 3 && <small>Choose up to three years.</small>}
            <div className="section recent">
              <h3>Recent chats</h3>
            </div>
            <nav>
              {!chats.length && <p>Your chats will appear here.</p>}
              {chats.map((c) => (
                <button
                  className={active === c.id ? "selected" : ""}
                  key={c.id}
                  onClick={() => switchTo(c.id)}
                >
                  <MessageSquare />
                  <span>{c.turns[0].question}</span>
                </button>
              ))}
            </nav>
            <div className="privacy">
              <ShieldCheck />
              <div>
                Local workspace<small>Chats stay in this tab</small>
              </div>
            </div>
          </aside>
        </>
      )}
      <main>
        <header>
          <button aria-label="Toggle sidebar" onClick={() => toggle(!side)}>
            <PanelLeft />
          </button>
          <b>Annual Report Copilot</b>
          <span className="spacer" />
          {!!reports.length && (
            <span className="status">
              <i />
              {reports.length} reports connected
            </span>
          )}
          <button aria-label="Help" onClick={() => showHelp(!help)}>
            <CircleHelp />
          </button>
        </header>
        {help && (
          <div className="help">
            <button aria-label="Close help" onClick={() => showHelp(false)}>
              <X />
            </button>
            <b>Using the copilot</b>
            <p>
              Choose up to three financial years. You can follow a financial
              lookup with a different year. Use physical PDF page numbers for a
              specific page.
            </p>
            Open a citation to check the original document. Use Shift + Enter
            for a new line. Chats clear on refresh.
          </div>
        )}
        <div className={"content " + (turns.length ? "chat" : "home")}>
          {!turns.length ? (
            <div className="intro">
              <img src={scene} alt="" />
              <h1>
                Ask the annual reports<span>.</span>
              </h1>
              <p>
                Explore IndianOil’s performance with answers linked to the
                source.
              </p>
            </div>
          ) : (
            <div className="scroll">
              <div className="thread">
                {turns.map((turn, i) => (
                  <article key={i}>
                    <div className="user">{turn.question}</div>
                    <small className="scope">
                      {turn.years.join(" · ")} ·{" "}
                      {turn.basis === "all" ? "All bases" : turn.basis}
                    </small>
                    <strong className="assistant">
                      <BookOpen />
                      Report Copilot
                    </strong>
                    {turn.error ? (
                      <p role="alert">
                        {turn.error}{" "}
                        <button
                          className="link"
                          onClick={() => {
                            edit(turn.question);
                            choose(turn.years);
                            filter(turn.basis);
                            input.current?.focus();
                          }}
                        >
                          Edit question
                        </button>
                      </p>
                    ) : !turn.result ? (
                      <p role="status">
                        <LoaderCircle className="spin" /> Working on your reply…
                      </p>
                    ) : (
                      <>
                        <div className="answer">
                          {turn.result.answer
                            .split(/(\[C\d+\])/g)
                            .map((s, j) => {
                              const c = turn.result!.citations.find(
                                  (c) => "[" + c.id + "]" === s,
                                ),
                                report = reports.find(
                                  (r) =>
                                    r.id === c?.documentId &&
                                    r.year === c.reportYear,
                                );
                              return c && report ? (
                                <button
                                  key={j}
                                  className="cite"
                                  onClick={() => open({ report, citation: c })}
                                >
                                  <FileText />
                                  {c.id} · {c.reportYear} · PDF p. {c.pdfPage}
                                  <ArrowUpRight />
                                </button>
                              ) : (
                                s
                              );
                            })}
                        </div>
                        <small className="note">
                          {turn.result.evidenceStatus === "partially_supported"
                            ? "Partial answer. "
                            : ""}
                          {turn.result.limitations.join(" ")}
                        </small>
                        {turn.result.answerId && (
                          <Feedback
                            key={turn.result.answerId}
                            id={turn.result.answerId}
                            memory={turn.result.memory}
                          />
                        )}
                      </>
                    )}
                  </article>
                ))}
                <div ref={end} />
              </div>
            </div>
          )}
          <div className="composeWrap">
            {error && (
              <p role="alert">
                {error}{" "}
                <button className="link" onClick={load}>
                  Retry
                </button>
              </p>
            )}
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              <textarea
                aria-label="Question"
                maxLength={1200}
                ref={input}
                value={question}
                onChange={(e) => edit(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Ask about IndianOil’s annual reports…"
              />
              <div className="actions">
                <details
                  className="picker"
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget))
                      e.currentTarget.open = false;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") e.currentTarget.open = false;
                  }}
                >
                  <summary className="pill">
                    <Layers />
                    {!years.length ? "Select reports" : scope}
                    <ChevronDown />
                  </summary>
                  <div className="options">
                    {reports.map((r) => (
                      <button
                        type="button"
                        aria-pressed={years.includes(r.year)}
                        key={r.id}
                        disabled={years.length >= 3 && !years.includes(r.year)}
                        onClick={() =>
                          choose(
                            years.includes(r.year)
                              ? years.filter((y) => y !== r.year)
                              : [...years, r.year],
                          )
                        }
                      >
                        FY {r.year} {years.includes(r.year) && <Check />}
                      </button>
                    ))}
                  </div>
                </details>
                <label className="basis">
                  <SlidersHorizontal />
                  <select
                    aria-label="Reporting basis"
                    value={basis}
                    onChange={(e) => filter(e.target.value)}
                  >
                    {bases.map((b) => (
                      <option key={b} value={b}>
                        {b === "all"
                          ? "All bases"
                          : b[0].toUpperCase() + b.slice(1)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </label>
                <span className="spacer" />
                {busy ? (
                  <button
                    className="send"
                    key="stop"
                    type="button"
                    aria-label="Stop"
                    onClick={() => request.current?.abort()}
                  >
                    <Square />
                  </button>
                ) : (
                  <button
                    className="send"
                    key="send"
                    aria-label="Send"
                    disabled={!question.trim()}
                  >
                    <ArrowUp />
                  </button>
                )}
              </div>
            </form>
          </div>
          {!turns.length && (
            <section className="library">
              <h2>
                <Library /> Browse annual reports
              </h2>
              <div className="cards">
                {!ready
                  ? "Loading reports…"
                  : reports.map((r) => (
                      <button
                        className="card"
                        key={r.id}
                        onClick={() => open({ report: r })}
                      >
                        <img
                          alt=""
                          src={"/api/reports/" + r.id + "/cover"}
                          onError={(e) => (e.currentTarget.hidden = true)}
                        />
                        <div>
                          <b>FY {r.year}</b>
                          <small>{r.pages} pages</small>
                        </div>
                        <ArrowUpRight />
                      </button>
                    ))}
              </div>
            </section>
          )}
        </div>
        <footer>
          AI can make mistakes. Verify important details against the original
          reports.
        </footer>
      </main>
      {viewer && (
        <Suspense fallback={<div className="help">Opening viewer…</div>}>
          <Viewer {...viewer} close={() => open(undefined)} />
        </Suspense>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
