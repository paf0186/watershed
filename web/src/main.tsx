import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "@fontsource-variable/atkinson-hyperlegible-mono/wght.css";
import { render } from "preact";
import { follow, read } from "./address.ts";
import { effect } from "@preact/signals";
import * as s from "./state.ts";
import "./styles.css";
import { theWords } from "./views/words.tsx";
import { App, thePicture } from "./ui/app.tsx";
import { warm } from "./warm.ts";

render(<App />, document.getElementById("app")!);
// For the tests, and for anyone curious in the console.
Object.assign(window, { watershed: { state: s, get picture() { return thePicture(); }, get words() { return theWords; } } });

effect(() => { if (s.callsReady.value) warm(); });

try {
  await s.loadIndex();
  await read(location.hash);
  follow();
} catch (error) {
  s.failure.value = `The data could not be loaded. ${(error as Error).message}`;
}
