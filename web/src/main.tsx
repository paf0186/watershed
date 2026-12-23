import "@fontsource-variable/atkinson-hyperlegible-next/wght.css";
import "@fontsource-variable/atkinson-hyperlegible-mono/wght.css";
import { render } from "preact";
import { follow, read } from "./address.ts";
import * as s from "./state.ts";
import "./styles.css";
import { theWords } from "./views/words.tsx";
import { App, thePicture } from "./ui/app.tsx";

render(<App />, document.getElementById("app")!);
// For the tests, and for anyone curious in the console.
Object.assign(window, { watershed: { state: s, get picture() { return thePicture(); }, get words() { return theWords; } } });

try {
  await s.loadIndex();
  await read(location.hash);
  follow();
} catch (error) {
  s.failure.value = `The data could not be loaded. ${(error as Error).message}`;
}
