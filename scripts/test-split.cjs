// Tests for the wide diff's pane arithmetic (spec 0081).
//
// The bug it fixes: the two panes of the two-column diff were sized against the whole panel
// (`(panelW - 1) / 2`), while the body's content is `panelW - BAR` — the vertical bar's strip
// is not free. The right pane was therefore 8px narrower than the left, and its horizontal
// scroll range was 8px shorter. The panes also used to be hand-clipped with a script-owned
// offset and a drawn-on bar; they are now real `overflow_x_scroll` areas with the host's
// `Scrollbar`, so the only arithmetic left is the width — which is what this pins.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__splitTests = { splitPaneW, BAR, SPLIT_MIN };\n";

const sandbox = {
  View: class View {}, console,
  notify() {}, setShared() {}, shared() { return null; }, closeOverlay() {}, props() { return {}; },
  exec: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  readTextFile: () => Promise.resolve(null), writeTextFile: () => Promise.resolve(null),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  theme: () => ({}), settings: () => ({}), appHome: () => "/home", home: () => "/home",
  exists: () => Promise.resolve(false),
};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { splitPaneW, BAR, SPLIT_MIN } = sandbox.__splitTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

console.log("── the two panes and the vertical bar fit the body exactly (spec 0081) ──");
{
  // Measured panel widths: 885 is the split panel used for the screenshots, 560 is the
  // narrowest panel that draws two columns at all.
  for (const panelW of [560, 700, 885, 1585]) {
    const paneW = splitPaneW(panelW);
    const used = paneW * 2 + 1 + BAR;
    check(`panelW ${panelW}: panes + divider + bar = the panel`, Math.abs(used - panelW) < 1e-9, used);
  }
}

console.log("── both panes are equal, which is the point (spec 0081) ──");
{
  // The old formula left the right pane 8px short; nothing else in the view knows about that,
  // so the two bars had different travel for the same content width.
  const panelW = 885, paneW = splitPaneW(panelW), bar = 8;
  const bodyW = panelW - bar;
  check("the divider is 1px", bodyW - paneW * 2 === 1, bodyW - paneW * 2);
  check("a pane is not the old (panelW - 1) / 2", paneW !== (panelW - 1) / 2, `${paneW} vs ${(panelW - 1) / 2}`);
  check("the difference is the bar's strip, one-sided", (panelW - 1) / 2 - paneW === bar / 2, (panelW - 1) / 2 - paneW);
}

console.log("── a squeezed panel keeps two readable columns (spec 0081) ──");
{
  // At a high zoom a panel can be `SPLIT_MIN` window px but far fewer layout px. The floor
  // wins over the arithmetic, and the view scrolls horizontally rather than drawing 20px panes.
  check("the floor is 80px", splitPaneW(120) === 80, splitPaneW(120));
  check("the floor is only for the squeezed case", splitPaneW(SPLIT_MIN) > 80, splitPaneW(SPLIT_MIN));
  check("split only starts at SPLIT_MIN", splitPaneW(SPLIT_MIN) * 2 + 1 + BAR === SPLIT_MIN, splitPaneW(SPLIT_MIN) * 2 + 1 + BAR);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
