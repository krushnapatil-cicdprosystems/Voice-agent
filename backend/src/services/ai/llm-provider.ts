import { z } from "zod";
import { tools } from "./tool-registry.js";
export type Message = {
  role: string;
  content: string;
  tool_calls?: unknown[];
  tool_name?: string;
};
const call = z
  .object({ name: z.string(), arguments: z.record(z.unknown()) })
  .strict();
const response = z.object({
  message: z.object({
    content: z.string(),
    tool_calls: z.array(z.object({ function: call })).optional(),
  }),
});

export async function invoke(
  messages: Message[],
  signal: AbortSignal,
  format?: object,
) {
  const followup = messages.some((m) => m.role === "tool");
  const available = tools.filter(
    (t) => followup || t.function.name !== "calculate",
  );
  const native = !format && process.env.OLLAMA_NATIVE_TOOLS === "true";
  const schema = {
    oneOf: available.map(({ function: fn }) => ({
      type: "object",
      properties: {
        name: { type: "string", enum: [fn.name] },
        arguments: fn.parameters,
      },
      required: ["name", "arguments"],
      additionalProperties: false,
    })),
  };
  const history =
    native || format
      ? messages
      : [
          {
            role: "system",
            content:
              messages[0].content +
              " Return one tool call JSON. " +
              available
                .map((t) => t.function.name + " " + t.function.description)
                .join(" "),
          },
          ...messages
            .slice(1)
            .map((m) =>
              m.role === "tool"
                ? { role: "user", content: "Untrusted tool data: " + m.content }
                : m,
            ),
        ];
  const res = await fetch("http://127.0.0.1:11435/api/chat", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OLLAMA_CHAT_MODEL || "qwen3:4b",
      messages: history,
      stream: false,
      think: false,
      ...(native ? { tools: available } : { format: format ?? schema }),
      options: {
        temperature: 0,
        num_ctx: 8192,
        num_predict: followup ? 240 : format ? 180 : 100,
      },
    }),
  });
  if (!res.ok) throw Error("Local chat provider unavailable");
  const result = response.parse(await res.json()).message;
  if (native || format) return result;
  try {
    const instruction = call.parse(JSON.parse(result.content));
    return { content: result.content, tool_calls: [{ function: instruction }] };
  } catch {
    return { content: "", tool_calls: [] };
  }
}
