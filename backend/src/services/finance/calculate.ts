import { Decimal } from "decimal.js";
import { z } from "zod";

const MathDecimal = Decimal.clone({ precision: 60 });
export const operand = z
  .object({
    source: z.string().regex(/^E\d+$/),
    metric: z.string().trim().min(2).max(100),
    value: z
      .string()
      .regex(/^-?(?:\d+|\d{1,3}(?:,\d{2})*,\d{3})(?:\.\d+)?$/)
      .max(24),
    unit: z.enum([
      "crore",
      "lakh",
      "million",
      "billion",
      "%",
      "MMTPA",
      "MW",
      "GW",
      "tonnes",
      "km",
      "INR",
      "USD",
    ]),
  })
  .strict();
export const calculation = z
  .object({
    operation: z.enum([
      "sum",
      "difference",
      "ratio",
      "growth",
      "percentage_points",
      "compare",
    ]),
    previous: operand,
    current: operand,
  })
  .strict();
const scale: Record<string, [string, string]> = {
  crore: ["count", "10000000"],
  lakh: ["count", "100000"],
  million: ["count", "1000000"],
  billion: ["count", "1000000000"],
  GW: ["power", "1000"],
  MW: ["power", "1"],
};
export function calculate(input: z.infer<typeof calculation>) {
  const { operation, previous: a, current: b } = input;
  const [family, factor] = scale[a.unit] ?? [a.unit, "1"];
  const [other, multiplier] = scale[b.unit] ?? [b.unit, "1"];
  if (family !== other) throw Error("Incompatible units");
  if (
    ["compare", "growth", "percentage_points"].includes(operation) &&
    a.metric.toLowerCase() !== b.metric.toLowerCase()
  )
    throw Error("Metric mismatch");
  const x = new MathDecimal(a.value.replaceAll(",", ""));
  const y = new MathDecimal(b.value.replaceAll(",", ""))
    .times(multiplier)
    .div(factor);
  const change = y.minus(x);
  const growth = x.gt(0) ? change.div(x).times(100).toFixed(2) : null;
  switch (operation) {
    case "sum":
      return { result: y.plus(x).toString(), unit: a.unit };
    case "ratio":
      if (x.isZero()) throw Error("Undefined ratio");
      return { result: y.div(x).toDecimalPlaces(10).toString(), unit: "ratio" };
    case "percentage_points":
      if (a.unit !== "%") throw Error("Requires percentages");
      return { result: change.toString(), unit: "percentage points" };
    case "growth":
      if (growth === null) throw Error("Nonpositive baseline");
      return { result: growth, unit: "%" };
    case "compare":
      return {
        result: change.toString(),
        unit: a.unit === "%" ? "percentage points" : a.unit,
        growthPercentage: growth,
      };
    default:
      return {
        result: change.toString(),
        unit: a.unit === "%" ? "percentage points" : a.unit,
      };
  }
}
