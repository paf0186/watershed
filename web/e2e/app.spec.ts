import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";

const VIEWS = ["map", "layers", "clusters", "words", "trace", "matrix", "table"];

/** Every test fails on an error in the page or the console. */
const test = base.extend<{ errors: string[] }>({
  errors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error" || /GL_INVALID|WebGL: (?!CONTEXT_LOST)/.test(m.text())) errors.push(m.text().slice(0, 200)); });
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

async function open(page: Page, hash = "#/sample/map") {
  await page.goto(`/${hash}`);
  // On a timer: one test holds back the frames that Playwright would otherwise count.
  await page.waitForFunction(() => (window as any).watershed?.state.historyReady.value, null, { polling: 50 });
}
const panel = (page: Page) => page.getByRole("complementary", { name: "Details" });

for (const view of VIEWS) test(`${view} opens from its address, with something in it`, async ({ page }) => {
  await open(page, `#/sample/${view}`);
  await expect(page.getByRole("navigation", { name: "View" }).locator("[aria-current]")).toHaveText(new RegExp(view, "i"));
  if (view === "table") await expect(page.getByRole("row")).not.toHaveCount(1);
  else if (view === "matrix") await expect(page.getByRole("table")).toBeVisible();
  else if (view === "trace") await expect(page.locator("main")).toContainText(/function/i);
  else if (view === "words") await expect.poll(() => page.evaluate(() => (window as any).watershed.words.count)).toBeGreaterThan(8);
  else {
    // More than one colour in the middle of the picture means that blocks are drawn.
    const shot = await page.locator(".scene canvas").first().screenshot();
    const colours = await page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)])), at = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      at.drawImage(image, 0, 0);
      const { data } = at.getImageData(image.width * 0.4, image.height * 0.3, image.width * 0.35, image.height * 0.4), seen = new Set<number>();
      for (let i = 0; i < data.length; i += 4) seen.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
      return seen.size;
    }, [...shot]);
    expect(colours).toBeGreaterThan(8);
  }
});

test("a tab that is opened behind another draws when it comes to the front", async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window), held: FrameRequestCallback[] = [];
    let front = false;
    window.requestAnimationFrame = (f) => (front ? real(f) : held.push(f));
    Object.assign(window, { toFront: () => { front = true; held.splice(0).forEach((f) => real(f)); } });
  });
  await open(page, "#/sample/layers");
  await page.waitForTimeout(300);
  await page.evaluate(() => (window as any).toFront());
  await page.waitForTimeout(300);  // an error in the drawing fails the test
});

test("find a function, read it, follow its calls and come back", async ({ page }) => {
  await open(page);
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: /Name, or parts/ }).fill("io_wr");
  await expect(page.getByRole("dialog").getByRole("option").first()).toContainText("io_write");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("heading", { name: "io_write()" })).toBeVisible();
  await expect(panel(page)).toContainText("int rc = lock_take(f);");
  await expect(page).toHaveURL(/at=core\/io\.c::io_write/);
  await panel(page).getByRole("button", { name: /io_submit/ }).first().click();
  await expect(panel(page).getByRole("heading", { name: "io_submit()" })).toBeVisible();
  // A call through the table of operations can reach both stores.
  await expect(panel(page)).toContainText("disk_write");
  await expect(panel(page)).toContainText("net_write");
  await page.goBack();
  await expect(panel(page).getByRole("heading", { name: "io_write()" })).toBeVisible();
  await page.goForward();
  await expect(panel(page).getByRole("heading", { name: "io_submit()" })).toBeVisible();
});

test("take a tour with the keys", async ({ page }) => {
  await open(page);
  await panel(page).getByRole("button", { name: /A write/ }).click();
  await expect(panel(page)).toContainText("The program asks for a write.");
  await page.keyboard.press("]");
  await page.keyboard.press("]");
  await expect(panel(page)).toContainText("The bytes land.");
  await expect(page).toHaveURL(/tour=write\.3/);
  await page.keyboard.press("[");
  await expect(panel(page)).toContainText("It takes a lock first.");
  await page.keyboard.press("Escape");
  await expect(panel(page).getByRole("heading", { name: "Sample" })).toBeVisible();
});

test("a pasted stack trace becomes a way through the picture", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Read a stack trace" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("Call Trace:\n disk_write+0x1/0x20 [store]\n io_submit+0x5/0x30 [core]\n vfs_write+0x1/0x2\n");
  await expect(page.getByRole("dialog")).toContainText("2 of 3 frames");
  await page.getByRole("dialog").getByRole("button", { name: "Show it in the picture" }).click();
  await expect(panel(page).getByRole("region", { name: "Stack trace" })).toContainText("io_submit");
  await expect(panel(page).getByRole("heading", { name: "disk_write()" })).toBeVisible();
});

test("what a function reaches, and the path to another", async ({ page }) => {
  await open(page, "#/sample/map?at=app/main.c::app_write");
  await panel(page).getByRole("button", { name: "What it reaches" }).click();
  await expect(page).toHaveURL(/reach=\d/);
  await page.keyboard.press("Escape");
  await panel(page).getByRole("button", { name: /Path from here/ }).click();
  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: /Name, or parts/ }).fill("net_send");
  await page.keyboard.press("Enter");
  await panel(page).getByRole("button", { name: "Find the way" }).click();
  await expect(panel(page)).toContainText(/app_write[\s\S]*io_write[\s\S]*io_submit[\s\S]*net_write[\s\S]*net_send/);
});

test("pick a word and see its functions", async ({ page }) => {
  await open(page, "#/sample/words");
  const at = await (await page.waitForFunction(() => (window as any).watershed.words?.look("disk"))).jsonValue();
  const box = (await page.locator(".words canvas").boundingBox())!;
  await page.mouse.click(box.x + at.x, box.y + at.y);
  await expect(page).toHaveURL(/word=disk/);
  await expect(panel(page)).toContainText("disk_write");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/word=/);
});

test("who works on it, and one person's part", async ({ page }) => {
  await open(page);
  await page.getByLabel("Colour shows").selectOption({ label: "Who works on it" });
  await expect(page.getByRole("region", { name: "Months to show" })).toBeVisible();
  await panel(page).getByRole("button", { name: /^Bo/ }).click();
  await expect(panel(page).getByRole("heading", { name: "Bo", exact: true })).toBeVisible();
  await expect(panel(page)).toContainText("disk.c");
  await expect(page).toHaveURL(/who=Bo/);
});

test("filters change what is drawn, and the address keeps them", async ({ page }) => {
  await open(page);
  const shown = () => page.evaluate(() => (window as any).watershed.state.shown.value.reduce((a: number, b: number) => a + b, 0));
  const before = await shown();
  await page.getByLabel("Tests").check();
  expect(await shown()).toBe(before + 1);
  await page.reload();
  await expect(page.getByLabel("Tests")).toBeChecked();
});

test("another project starts afresh", async ({ page }) => {
  await open(page, "#/sample/map?at=core/io.c::io_write");
  await page.getByRole("navigation", { name: "Project" }).getByRole("button").nth(1).click();
  await expect(page).toHaveURL(/#\/second\/map$/);
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Sample");
});

test("a dialog keeps the focus, and gives it back", async ({ page }) => {
  await open(page);
  const help = page.getByRole("button", { name: "Help" });
  await help.press("Enter");  // Safari does not focus a button that is clicked
  await expect(page.getByRole("dialog")).toBeVisible();
  for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
  // Past the end of the dialog is the browser's own bar, never the page behind.
  expect(await page.evaluate(() => { const at = document.activeElement; return !at || at.closest("dialog") ? "dialog" : at.tagName; })).toMatch(/dialog|BODY|HTML/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(help).toBeFocused();
});

test("the first Tab offers a way past the header", async ({ page, browserName }) => {
  await open(page);
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");  // Safari's Tab leaves links out
  await expect(page.getByRole("link", { name: "Skip to the picture" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
});

test("nothing is drawn while nothing changes", async ({ page }) => {
  await open(page);
  await page.waitForTimeout(500);
  const count = () => page.evaluate(() => (window as any).watershed.picture.stage.renderer.info.render.frame as number);
  const before = await count();
  await page.waitForTimeout(1000);
  expect(await count()).toBe(before);
  await page.keyboard.press("3");
  await expect.poll(count).toBeGreaterThan(before);
});

for (const theme of ["light", "dark", "contrast"]) for (const view of VIEWS)
  test(`${view} in ${theme} passes the accessibility checks, with no small text`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("watershed-theme", t), theme);
    await open(page, `#/sample/${view}?at=core/io.c::io_write`);
    await expect(panel(page)).toContainText("lock_take(f)");
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "wcag2aaa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => `${n.target} ${n.any[0]?.message ?? ""}`).join(" | ")}`)).toEqual([]);
    const small = await page.evaluate(() => {
      const out = new Set<string>(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const el = node.parentElement!, size = parseFloat(getComputedStyle(el).fontSize);
        if (node.textContent!.trim() && el.checkVisibility() && size < 14 && !["SCRIPT", "STYLE"].includes(el.tagName)) out.add(`${el.tagName}.${el.className} ${size}px ${node.textContent!.trim().slice(0, 20)}`);
      }
      return [...out];
    });
    expect(small).toEqual([]);
  });

for (const view of VIEWS) test(`${view} fits a phone and the largest text`, async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("watershed-text", "xl"));
  await page.setViewportSize({ width: 375, height: 740 });
  await open(page, `#/sample/${view}?at=core/io.c::io_write`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const main = (await page.locator("main").boundingBox())!;
  expect(main.height).toBeGreaterThan(200);
});

base("without 3D the page says so and offers the other views", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext as (...a: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) { return kind.startsWith("webgl") ? null : real.call(this, kind, ...rest); } as never;
  });
  await open(page);
  await expect(page.getByRole("alert")).toContainText("cannot draw in 3D");
  await page.getByRole("alert").getByRole("button", { name: "Words" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).watershed.words?.count)).toBeGreaterThan(8);
});

const look = <T>(page: Page, what: (w: any) => T) => page.evaluate(`(${what})(window.watershed)`) as Promise<T>;

test("a picture that was zoomed stays so when the space around it changes", async ({ page }) => {
  await open(page);
  expect(await look(page, (w) => w.picture.stage.whole)).toBe(true);
  const box = (await page.locator(".scene canvas").first().boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await page.mouse.wheel(0, -400);
  await expect.poll(() => look(page, (w) => w.picture.stage.whole)).toBe(false);
  await page.waitForTimeout(700);  // the zoom runs on a little
  const far = () => look(page, (w) => w.picture.stage.camera.position.distanceTo(w.picture.stage.controls.target));
  const before = await far();
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(200);
  expect(Math.abs(await far() - before)).toBeLessThan(before * 0.01);
});

test("the count of files above the cover follows what is drawn", async ({ page }) => {
  await open(page, "#/sample/map?cover=0.5");
  const note = page.getByText(/\d+ of \d+ files stand above it/);
  const level = await note.textContent();
  await page.getByLabel("Height shows").selectOption({ label: "Lines" });
  await expect(note).not.toHaveText(level!);
});

test("source that did not arrive is asked for again", async ({ page, errors }) => {
  let broken = true;
  await page.route("**/source/**", (route) => (broken ? route.fulfill({ status: 503, body: "" }) : route.continue()));
  await open(page, "#/sample/map?at=core/io.c::io_write");
  await expect(panel(page)).toContainText(/could not|cannot/i);
  broken = false;
  await page.keyboard.press("Escape");
  await look(page, (w) => w.state.selectFunc(w.state.model.value.named("io_write")[0]));
  await expect(panel(page).getByRole("region", { name: /Source of/ })).toContainText("io_submit(f)");
  errors.splice(0);  // the browser reports the 503 itself
});

test("a search that is open while the project changes looks in the new one", async ({ page }) => {
  await open(page);
  await page.keyboard.press("/");
  const box = page.getByRole("combobox", { name: /Name, or parts/ });
  await box.fill("io_write");
  await page.keyboard.press("ArrowDown");
  await look(page, (w) => w.state.openProject("second"));
  await page.waitForFunction(() => (window as any).watershed.state.projectId.value === "second");
  await expect(box).toHaveValue("io_write");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/second\/map\?at=core\/io.c::io_write/);
});

test("clusters with nothing in them say so, and the other views still work", async ({ page }) => {
  await open(page, "#/sample/clusters");
  await look(page, (w) => {
    const m = w.state.model.value;
    m.files.calls3d.fill(9999);
    w.state.shown.value; w.state.showTests.value = true;
  });
  await expect(page.getByText("No file here calls another")).toBeVisible();
  await page.keyboard.press("1");
  await page.waitForTimeout(300);
  expect(await look(page, (w) => w.picture.stage.camera.position.toArray().every(Number.isFinite))).toBe(true);
});

test("a stack trace can be passed on as a link", async ({ page }) => {
  await open(page, "#/sample/map?stack=app/main.c::app_write..core/io.c::io_write..store/disk.c::disk_write");
  await expect(panel(page).getByRole("region", { name: "Stack trace" })).toContainText("io_write");
  await expect(panel(page).getByRole("heading", { name: "disk_write()" })).toBeVisible();
  await page.keyboard.press("5");
  await expect(page.locator(".trace-row")).toContainText("app_write");
  await page.setViewportSize({ width: 900, height: 700 });
  await page.reload();
  await expect(page.locator(".trace-card").last()).toBeInViewport({ ratio: 0.5 });
});

test("a link puts what it names in the free part of the picture, as the keys do", async ({ page }) => {
  const at = () => look(page, (w) => {
    const { picture, state } = w, b = picture.layout.boxes, i = state.place.value.file * 6;
    return picture.stage.project(b[i], b[i + 1] + b[i + 4], b[i + 2]);
  });
  await open(page, "#/sample/map?tour=write.2");
  await page.waitForTimeout(300);
  await page.keyboard.press("]");
  await page.waitForTimeout(300);
  const walked = await at();
  await page.goto("about:blank");
  await open(page, "#/sample/map?tour=write.3");
  await page.waitForTimeout(300);
  const linked = await at(), edges = await look(page, (w) => w.picture.stage.edges);
  expect(walked.x).toBeGreaterThan(edges.left + 40);
  expect(linked.x).toBeGreaterThan(edges.left + 40);
});
