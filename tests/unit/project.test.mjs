// Static consistency checks: wiring, manifest, versions and packaging.
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { FIREFOX_ID, build, e2eManifest, firefoxManifest, readSourceManifest } from "../../scripts/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const en = JSON.parse(read("src/_locales/en/messages.json"));
const manifest = readSourceManifest();
const scripts = fs.readdirSync(path.join(ROOT, "src")).filter((file) => file.endsWith(".mjs"));
const staticImports = (file) =>
  [...read(`src/${file}`).matchAll(/^(?:import\s[^;]*?from\s+|import\s+)"([^"]+)";/gm)].map((match) => match[1]);

function readZip(buffer) {
  const entries = new Map();
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, "end of central directory");
  let offset = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < buffer.readUInt16LE(end + 10); index += 1) {
    assert.equal(buffer.readUInt32LE(offset), 0x02014b50);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    const local = buffer.readUInt32LE(offset + 42);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = zlib.inflateRawSync(buffer.subarray(start, start + buffer.readUInt32LE(offset + 20)));
    assert.equal(zlib.crc32(data), buffer.readUInt32LE(offset + 16), `crc of ${name}`);
    entries.set(name, data);
    offset += 46 + nameLength;
  }
  return entries;
}

describe("wiring", () => {
  for (const name of ["popup", "editor"]) {
    const html = read(`src/${name}.html`);
    const js = read(`src/${name}.mjs`);

    it(`${name}: every element and every text the script uses exists`, () => {
      const ids = [...js.matchAll(/\$\("#([a-z0-9-]+)"\)/g)].map((match) => match[1]);
      assert.ok(ids.length > 4);
      for (const id of ids) {
        assert.match(html, new RegExp(`id="${id}"`), `#${id}`);
      }
      const keys = [
        ...[...html.matchAll(/data-i18n(?:-[a-z-]+)?="([A-Za-z0-9_]+)"/g)].map((match) => match[1]),
        ...[...js.matchAll(/\bt\(\s*"([A-Za-z0-9_]+)"/g)].map((match) => match[1]),
        ...[...js.matchAll(/"((?:hint|error)[A-Z][A-Za-z]+)"/g)].map((match) => match[1]),
      ];
      assert.ok(keys.length > 8);
      for (const key of keys) {
        assert.ok(en[key], `missing message: ${key}`);
      }
    });

    it(`${name}: only local scripts and styles, no inline code`, () => {
      assert.doesNotMatch(html, /https?:\/\//);
      assert.doesNotMatch(html, /<script(?![^>]*src=")|<style|\sstyle=|\son[a-z]+=/i);
      assert.doesNotMatch(html, /<select|<input|<details|<dialog/, "designed controls only");
    });
  }

  it("names every colour, thickness and tool", async () => {
    const { COLORS, LINE } = await import("../../src/marks.mjs");
    for (const key of [...Object.keys(COLORS).map((color) => `color_${color}`), ...Object.keys(LINE).map((size) => `size_${size}`)]) {
      assert.ok(en[key], key);
    }
  });

  it("has no message that nobody uses", () => {
    const everything = [...scripts, "popup.html", "editor.html", "manifest.json"].map((file) => read(`src/${file}`)).join("\n");
    const unused = Object.keys(en).filter((key) => !/^(color|size)_/.test(key) && !new RegExp(`\\b${key}\\b|__MSG_${key}__`).test(everything));
    assert.deepEqual(unused, []);
  });

  it("never talks to a server, runs text as code or leaves debug output", () => {
    for (const file of scripts) {
      const source = read(`src/${file}`);
      assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/, file);
      assert.doesNotMatch(source, /console\.|debugger/, file);
      // Only its own language files may be read, and only from the package (src/i18n.mjs).
      const withoutOwnFiles = source.replace("fetch(runtime.getURL(`_locales/", "");
      assert.doesNotMatch(withoutOwnFiles, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/, `${file} talks to the network`);
      assert.doesNotMatch(source.replaceAll("http://www.w3.org/2000/svg", ""), /https?:\/\//, file);
    }
  });

  it("nothing heavy stands between the toolbar click and the small window", () => {
    assert.deepEqual(staticImports("popup.mjs"), ["./errors.mjs", "./i18n.mjs"]);
    assert.deepEqual(staticImports("errors.mjs"), []);
    assert.deepEqual(staticImports("i18n.mjs"), []);
    assert.ok(!staticImports("editor.mjs").includes("./pdf.mjs"), "PDF code is loaded by the people who use it");
    for (const file of ["popup.css", "editor.css", "tokens.css"]) {
      assert.doesNotMatch(read(`src/${file}`), /@import|url\("?(?!"?data:)/, file);
    }
  });

  it("the background code never touches a document", () => {
    for (const file of ["background.mjs", "capture.mjs", "errors.mjs", "shelf.mjs"]) {
      const code = read(`src/${file}`).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      assert.doesNotMatch(code, /\bdocument\.|\bwindow\.|localStorage|new Image/, file);
    }
    // i18n.mjs is shared with the pages: there the document is only a parameter.
    assert.doesNotMatch(read("src/i18n.mjs").replace("localizeDocument(root = document)", "").replace(/\/\/.*$/gm, ""), /\bdocument\.|\bwindow\./);
    assert.deepEqual(staticImports("background.mjs"), ["./capture.mjs", "./capture-page.mjs", "./errors.mjs", "./i18n.mjs", "./shelf.mjs"]);
  });

  it("styles know dark mode, keyboard focus and reduced motion", () => {
    const css = ["tokens.css", "popup.css", "editor.css"].map((file) => read(`src/${file}`)).join("\n");
    assert.match(css, /prefers-color-scheme: dark/);
    assert.match(css, /:focus-visible/);
    assert.match(css, /prefers-reduced-motion/);
  });
});

describe("manifest", () => {
  it("asks for nothing but the page the user presses the button on", () => {
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
    for (const key of ["optional_permissions", "host_permissions", "optional_host_permissions", "content_scripts", "web_accessible_resources", "content_security_policy", "externally_connectable"]) {
      assert.equal(manifest[key], undefined, key);
    }
  });

  it("references only existing files and messages", () => {
    const files = [...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon), manifest.action.default_popup, manifest.background.service_worker];
    for (const file of files) {
      assert.ok(fs.existsSync(path.join(ROOT, "src", file)), file);
    }
    for (const match of JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) {
      assert.ok(en[match[1]], match[1]);
    }
    assert.ok(Object.values(manifest.commands).filter((command) => command.suggested_key).length <= 4, "browser limit");
  });

  it("icons have the declared pixel sizes", () => {
    for (const [size, file] of Object.entries(manifest.icons)) {
      const png = fs.readFileSync(path.join(ROOT, "src", file));
      assert.equal(png.toString("ascii", 1, 4), "PNG");
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)], file);
    }
  });

  it("keeps one version everywhere", () => {
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.equal(JSON.parse(read("package.json")).version, manifest.version);
    assert.match(read("CHANGELOG.md"), new RegExp(`## \\[${manifest.version.replaceAll(".", "\\.")}\\]`));
  });
});

describe("packages", () => {
  let result;
  before(() => {
    result = build({ quiet: true });
  });

  it("hold the same code for every browser, and nothing else", () => {
    const names = Object.values(result.outputs).map((file) => [...readZip(fs.readFileSync(file)).keys()]);
    assert.deepEqual(names[1], names[0]);
    assert.deepEqual(names[2], names[0]);
    assert.ok(names[0].every((name) => /^(manifest\.json|[a-z0-9-]+\.(mjs|html|css)|icons\/icon-\d+\.png|_locales\/\w+\/messages\.json)$/.test(name)), names[0].join());
  });

  it("the store package has no key, the unpacked one keeps it", () => {
    const manifestOf = (file) => JSON.parse(readZip(fs.readFileSync(file)).get("manifest.json"));
    assert.equal(manifestOf(result.outputs.store).key, undefined);
    assert.equal(manifestOf(result.outputs.chromium).key, manifest.key);
  });

  it("Firefox gets its own background and ID and never collects data", () => {
    const firefox = firefoxManifest(manifest);
    assert.deepEqual(firefox.background, { scripts: ["background.mjs"], type: "module" });
    assert.deepEqual([firefox.key, firefox.incognito, firefox.minimum_chrome_version], [undefined, undefined, undefined]);
    assert.equal(firefox.browser_specific_settings.gecko.id, FIREFOX_ID);
    assert.equal(FIREFOX_ID, "{f3dffd6e-a820-42bb-92da-61dc26248585}", "never changes after the first release");
    assert.deepEqual(firefox.browser_specific_settings.gecko.data_collection_permissions, { required: ["none"] });
  });

  it("are the same bytes every time", () => {
    const bytes = Object.values(result.outputs).map((file) => fs.readFileSync(file));
    const again = Object.values(build({ quiet: true }).outputs).map((file) => fs.readFileSync(file));
    assert.ok(bytes.every((data, index) => data.equals(again[index])));
  });

  it("site access exists in the test build only", () => {
    assert.deepEqual(e2eManifest(manifest).host_permissions, ["<all_urls>"]);
    assert.equal(manifest.host_permissions, undefined);
  });
});

it("the store has a description in every language of the extension", () => {
  const root = new URL("../../", import.meta.url);
  const locales = fs.readdirSync(new URL("src/_locales/", root)).filter((name) => !name.startsWith("."));
  const files = fs.readdirSync(new URL("docs/store/", root));
  assert.deepEqual(files.toSorted(), locales.map((locale) => `${locale}.txt`).toSorted());
  for (const file of files) {
    const text = fs.readFileSync(new URL(`docs/store/${file}`, root), "utf8");
    assert.ok(text.includes("Pagepic"), file);
    assert.ok(text.length > 300 && text.length < 16_000, `${file}: ${text.length} characters`);
    assert.ok(!text.includes("\u2014"), `${file}: em dash`);
    for (const part of ["PNG", "JPG", "PDF", "Alt+"]) {
      assert.ok(text.includes(part), `${file}: ${part}`);
    }
  }
});
