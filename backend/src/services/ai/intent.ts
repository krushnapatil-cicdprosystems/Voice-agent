import { invoke } from "./llm-provider.js";
import { requestedMetrics } from "../finance/statements.js";
export function message(answer: string, evidenceStatus = "clarification") {
  return {
    status: "success",
    answer,
    evidenceStatus,
    citations: [],
    limitations: [],
    tables: [],
    charts: [],
    metadata: { toolCalls: 0, retrievalRounds: 0, tools: [] },
  };
}
const range = /(?<!\d)(\d{4})\s*[-–—/]\s*(\d{4}|\d{2})(?!\d)/g;
export function resolveQuestion(
  question: string,
  available: string[],
  previous?: string,
) {
  if (
    previous &&
    /\b(?:directors?|board)\b/i.test(previous) &&
    /^(?:finance|refineries|marketing|human resources|pipelines|planning and business development|research and development|chairman|independent directors?|full board|all directors|all)[?.!]?$/i.test(
      question,
    )
  ) {
    const priorYears = previous.match(range)?.join(" and ") ?? "";
    question =
      (/^(?:full board|all)/i.test(question)
        ? "list all directors"
        : "director " + question) +
      " " +
      priorYears;
  }
  const malformed = question.match(
    /(?<!\d)(\d{5,})\s*[-–—/]\s*(\d{2,4})(?!\d)/,
  );
  if (malformed) {
    const options = available.filter((y) =>
      y.endsWith("-" + malformed[2].slice(-2)),
    );
    return {
      error:
        malformed[0] +
        " has too many digits in the starting year. " +
        (options.length === 1
          ? "Did you mean FY " + options[0] + "?"
          : "Which year did you mean? " + available.join(", ")),
    };
  }
  const matches = [...question.matchAll(range)];
  const years = new Set<string>();
  for (const match of matches) {
    const next = String(Number(match[1]) + 1);
    const year = match[1] + "-" + next.slice(-2);
    if (match[2] !== next && match[2] !== next.slice(-2))
      return {
        error:
          match[0] +
          " is not a consecutive financial year. Which year did you mean? Selected years include " +
          available.join(", ") +
          ".",
      };
    if (!available.includes(year))
      return {
        error:
          "FY " +
          year +
          " is outside your selection. Select that report or choose from " +
          available.join(", ") +
          ".",
      };
    years.add(year);
  }
  const remainder = question
    .replace(range, " ")
    .replace(
      /\b(?:and|what|about|how|for|in|fy|instead|please|i|meant|sorry|the|year|financial)\b/gi,
      " ",
    )
    .replace(/[\s.,?!]/g, "");
  if (years.size && !remainder && previous) {
    const prior = requestedMetrics(
      previous.replace(/\d{5,}\s*[-–—/]\s*\d{2,4}/g, ""),
    ).map((m) => previous.match(m.term)![0]);
    if (prior.length)
      question =
        (previous.match(/\b(?:standalone|consolidated)\b/i)?.[0] ?? "") +
        " " +
        prior.join(" and ") +
        " for " +
        [...years].join(" and ");
  }
  if (!years.size) {
    const fy = question.match(/\bfy\s*['’]?(\d{2}|\d{4})\b/i);
    if (fy) {
      const options = available.filter((y) =>
        String(Number(y.slice(0, 4)) + 1).endsWith(fy[1]),
      );
      if (options.length !== 1)
        return {
          error:
            "Please choose the financial year from " +
            available.join(", ") +
            ".",
        };
      years.add(options[0]);
      question = question.replace(fy[0], options[0]);
    } else if (
      requestedMetrics(question.replace(/\b\d{4}\b/g, "")).length &&
      /\b\d{4}\b/.test(question)
    )
      return {
        error:
          "Which financial year do you mean? Please use one of " +
          available.join(", ") +
          ".",
      };
  }
  return { question, years: years.size ? [...years] : available };
}
export function conversational(text: string) {
  const clean = text
    .toLowerCase()
    .replace(/[!?,.'’\s]+/g, " ")
    .trim();
  return /^(?:(?:hi+|hii+|hello+|greetings|hola|good day|hey+|namaste|good (?:morning|afternoon|evening|night)|thanks|thank you|bye|ok|okay|help|how are you(?: doing)?|how s it going|what s up|who are you|what can you do|what is your name|can you help me|how do i use (?:this|you)|let s chat|can we chat|how can you help(?: me)?|what can you help me with|what can i ask(?: you)?|how are you doing today|tell me a joke|you re welcome|there|copilot|friend|again|so much|very much)(?: |$))+$/.test(
    clean,
  );
}
export async function smallTalk(
  question: string,
  years: string[],
  signal: AbortSignal,
) {
  const count = years.length;
  const context =
    count === 0
      ? "Choose a report whenever you’re ready."
      : count === 1
        ? "You’re looking at FY " + years[0] + "."
        : count + " annual reports are selected.";
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone: "Asia/Kolkata",
    }).format(new Date()),
  );
  const greeting =
    hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const welcome =
    greeting + "! " + context + " What would you like to explore?";
  if (
    /^(?:hi+|hey+|hello+|namaste|hola|greetings|good (?:day|morning|afternoon|evening))(?:\s+(?:there|copilot|friend))?[\s!,.?]*$/i.test(
      question,
    )
  )
    return message(welcome, "conversation");
  const result = await invoke(
    [
      {
        role: "system",
        content:
          "Write the final chat reply directly to the person in the reply field. Be friendly and brief. You are IndianOil Annual Report Copilot. You can search reports, check financial statements and show cited PDF pages. " +
          context +
          " No company facts, analysis, reasoning or descriptions of the user.",
      },
      { role: "user", content: question },
    ],
    signal,
    {
      type: "object",
      properties: { reply: { type: "string", maxLength: 240 } },
      required: ["reply"],
      additionalProperties: false,
    },
  );
  try {
    const { reply } = JSON.parse(result.content);
    if (
      typeof reply === "string" &&
      reply.trim() &&
      reply.length <= 240 &&
      !/\b(?:the user|i should|i need to|my response|user said)\b|<\/?think>/i.test(
        reply,
      )
    )
      return message(reply.trim(), "conversation");
  } catch {}
  return message(welcome, "conversation");
}
