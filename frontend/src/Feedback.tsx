import { useState } from "react";
import { ThumbsUp, ThumbsDown, RefreshCw, BookOpenCheck } from "lucide-react";
import { create } from "zustand";
import { api, type Result } from "./api";
type Vote = 1 | -1 | null;
const useRatings = create<{
  votes: Record<string, Vote>;
  setVote: (id: string, vote: Vote) => void;
}>((set) => ({
  votes: {},
  setVote: (id, vote) => set((s) => ({ votes: { ...s.votes, [id]: vote } })),
}));
export function Feedback({
  id,
  memory,
}: {
  id: string;
  memory: Result["memory"];
}) {
  const vote = useRatings((s) => s.votes[id]);
  const save = useRatings((s) => s.setVote);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  async function rate(choice: Vote) {
    setSending(true);
    setError(false);
    try {
      const result = await api<{ vote: Vote }>("feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answerId: id,
          vote: vote === choice ? null : choice,
        }),
      });
      save(id, result.vote);
    } catch {
      setError(true);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="feedback">
      {memory === "reused" && (
        <span title="Checked the saved answer against the current source pages">
          <BookOpenCheck /> Reused after source check
        </span>
      )}
      {memory === "rechecked" && (
        <span>
          <RefreshCw /> Fresh lookup after feedback
        </span>
      )}
      <div role="group" aria-label="Rate this answer">
        <button
          aria-label="Helpful"
          title="Helpful"
          disabled={sending}
          aria-pressed={vote === 1}
          onClick={() => rate(1)}
        >
          <ThumbsUp />
        </button>
        <button
          aria-label="Not helpful"
          title="Not helpful"
          disabled={sending}
          aria-pressed={vote === -1}
          onClick={() => rate(-1)}
        >
          <ThumbsDown />
        </button>
      </div>
      <span role="status">
        {error
          ? "Rating not saved. Try again."
          : sending
            ? "Saving…"
            : vote === 1
              ? "Marked helpful"
              : vote === -1
                ? "Marked for a fresh lookup"
                : vote === null
                  ? "Rating removed"
                  : "Was this helpful?"}
      </span>
    </div>
  );
}
