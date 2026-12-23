import type { Word } from "../data/words.ts";
import { cloud, type Cloud, type Ink } from "./cloud.ts";

export interface Order { id: number; words: Word[]; groups: Parameters<typeof cloud>[1]; aspect: number; inks: Map<string, Ink>; lead: number; least: number }
export interface Made { id: number; cloud: Cloud; took: number }

/** Clouds are packed here, so that the page never stops while one is made. */
onmessage = ({ data }: MessageEvent<Order>) => {
  const began = performance.now(), made = cloud(data.words, data.groups, data.aspect, (text) => data.inks.get(text)!, data.lead, data.least);
  postMessage({ id: data.id, cloud: made, took: performance.now() - began } satisfies Made);
};
