// The colour of the page's ground by New York's clock and the stock market's calendar.
// Pure, so that the tests can read it.
export type Mood = "dawn" | "day" | "dusk" | "night" | "shut";

/** `day` is New York's, 0 for Sunday; `hour` its hour with the minutes as a part. `shut` is the
 *  contract's own calendar where it has been read; without it, the week the market keeps: from Sunday
 *  20:00 to Friday 20:00. */
export function moodAt(day: number, hour: number, shut?: boolean): Mood {
  if (shut ?? (day === 6 || (day === 5 && hour >= 20) || (day === 0 && hour < 20))) return "shut";
  return hour >= 20 || hour < 4 ? "night" : hour < 9.5 ? "dawn" : hour < 16 ? "day" : "dusk";
}
