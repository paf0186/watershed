import { computed } from "@preact/signals";
import { apart, groupColour } from "../scene/colour.ts";
import { colourSlots, plates } from "../scene/layouts.ts";
import * as s from "../state.ts";

const slots = computed(() => {
  const m = s.model.value;
  return m ? colourSlots(m, plates(m), apart) : [];
});
const colours = computed(() => slots.value.map((slot) =>
  `rgb(${groupColour(slot, 0.6, s.dark.value).map((v) => Math.round(v * 255)).join(" ")})`));

/** A subsystem's colour in lists and tables: the same as in the picture. */
export const colourOf = (group: number): string => colours.value[group] ?? "gray";
