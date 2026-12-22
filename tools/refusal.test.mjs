import assert from "node:assert/strict";
import { test } from "node:test";
import { describe } from "./refusal.mjs";

test("held and refund events read as their reason; a fill as filled", () => {
  const lines = describe([
    { topics: ["held"], data: [9, 1, 476] },
    { topics: ["transfer", "C…", "G…"], data: "1" },
    { topics: ["refund", "G…"], data: [true, "2000000000", 10] },
    { topics: ["held"], data: [19, 1, 0] },
    { topics: ["fill", "G…"], data: [true, "1000000000"] },
  ]);
  assert.deepEqual(lines, [
    "held, reason #9: No two price sources agree within 1%, so orders wait.",
    "refunded, reason #10: The pool cannot take that much: holders' claims would pass 80% of LP equity.",
    "held, reason #19: USDC is more than 2% off $1 on Reflector, so every price is refused.",
    "filled",
  ]);
});
