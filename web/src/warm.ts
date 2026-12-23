import { gradualWords } from "./data/words.ts";
import { fileLinks } from "./scene/picture.ts";
import { prepare } from "./scene/type.ts";
import { spare } from "./spare.ts";
import * as s from "./state.ts";

/** What the views will want is made while nothing else happens, so that the first use of each is as quick as the next. */
export function warm(): void {
  const m = s.model.peek();
  if (!m) return;
  const work: (() => boolean)[] = [
    () => { fileLinks(m, 0); return false; },
    m.callerCounts.more, m.lowNames.more, m.lowFullNames.more, gradualWords(m).more, m.calleeCounts.more,
  ];
  spare(() => {
    if (s.model.peek() !== m) return false;
    if (work.length && !work[0]()) work.shift();
    if (!work.length) prepare();
    return work.length > 0;
  });
}
