const test = require("node:test")
const assert = require("node:assert")
const Packages = require("../core/Packages.js")

const SEARCH = [
  "core/pacman 7.1.0-4 [installed]",
  "    A library-based package manager with dependency support",
  "extra/firefox 146.0-1 [installed: 145.0-1]",
  "    Fast, Private & Safe Web Browser",
  "extra/firefox-developer-edition 147.0b1-1",
  "    Developer Edition of the popular Firefox web browser",
  "extra/python-pacman-mirrors 1.0-1 (devel)",
  "    Mirror ranking helper",
  "omarchy/aether 4.33.0-1",
  "    Theme manager",
  "bogus line without slash",
  "extra/BAD;rm 1-1",
  "    should be skipped"
].join("\n")

test("parseSearch reads repo, name, version, description and installed state", () => {
  const pkgs = Packages.parseSearch(SEARCH)
  assert.deepStrictEqual(pkgs.map(p => p.name), ["pacman", "firefox", "firefox-developer-edition", "python-pacman-mirrors", "aether"])
  const pacman = pkgs[0]
  assert.strictEqual(pacman.repo, "core")
  assert.strictEqual(pacman.version, "7.1.0-4")
  assert.strictEqual(pacman.installed, true)
  assert.strictEqual(pacman.installedVersion, "7.1.0-4")
  assert.strictEqual(pacman.description, "A library-based package manager with dependency support")
  assert.strictEqual(pkgs[1].installedVersion, "145.0-1")
  assert.strictEqual(pkgs[2].installed, false)
  assert.strictEqual(pkgs[3].groups, "devel")
})

test("matches ranks exact, prefix, word and description hits", () => {
  const pkgs = Packages.parseSearch(SEARCH)
  assert.deepStrictEqual(Packages.matches(pkgs, "firefox", "all").map(p => p.name), ["firefox", "firefox-developer-edition"])
  assert.deepStrictEqual(Packages.matches(pkgs, "pacman", "all").map(p => p.name), ["pacman", "python-pacman-mirrors"])
  assert.deepStrictEqual(Packages.matches(pkgs, "theme", "all").map(p => p.name), ["aether"])
  assert.deepStrictEqual(Packages.matches(pkgs, "firefox web", "all").map(p => p.name), ["firefox", "firefox-developer-edition"])
  assert.deepStrictEqual(Packages.matches(pkgs, "firefox", "available").map(p => p.name), ["firefox-developer-edition"])
  assert.deepStrictEqual(Packages.matches(pkgs, "", "installed").map(p => p.name), ["firefox", "pacman"])
})

test("sections show installed packages on an empty search and cap results", () => {
  const pkgs = Packages.parseSearch(SEARCH)
  const empty = Packages.sections(pkgs, "", "all")
  assert.strictEqual(empty.length, 1)
  assert.match(empty[0].title, /^Installed/)
  assert.deepStrictEqual(empty[0].rows.map(r => r.candidate.id), ["package:extra/firefox", "package:core/pacman"])
  const many = []
  for (let i = 0; i < Packages.RESULT_LIMIT + 5; i++) many.push({ repo: "extra", name: "lib" + i, version: "1", description: "", installed: false, installedVersion: "" })
  const capped = Packages.sections(many, "lib", "all")
  assert.strictEqual(capped[0].rows.length, Packages.RESULT_LIMIT)
  assert.match(capped[0].title, /of 205/)
  assert.deepStrictEqual(Packages.sections(pkgs, "zzz-none", "all"), [])
})

test("find, actions and detail", () => {
  const pkgs = Packages.parseSearch(SEARCH)
  const ff = Packages.find(pkgs, "package:extra/firefox")
  assert.strictEqual(ff.name, "firefox")
  assert.strictEqual(Packages.find(pkgs, "package:core/firefox"), null)
  assert.deepStrictEqual(Packages.actionsFor(ff, null).map(a => a.id), ["open", "remove", "copy-name"])
  assert.strictEqual(Packages.actionsFor(ff, null)[0].title, "Update Package")
  const dev = Packages.find(pkgs, "package:extra/firefox-developer-edition")
  assert.deepStrictEqual(Packages.actionsFor(dev, { URL: "https://mozilla.org" }).map(a => a.id), ["open", "copy-name", "open-url"])
  const d = Packages.detail(dev, null)
  assert.match(d.text, /Loading details/)
})

test("parseInfo joins continuation lines", () => {
  const info = Packages.parseInfo([
    "Repository      : extra",
    "Name            : firefox",
    "URL             : https://www.mozilla.org/firefox/",
    "Depends On      : gtk3  libxt",
    "Optional Deps   : hunspell-en_US: spell checking",
    "                  libnotify: notifications",
    "Download Size   : 80.00 MiB"
  ].join("\n"))
  assert.strictEqual(info.Name, "firefox")
  assert.strictEqual(info.URL, "https://www.mozilla.org/firefox/")
  assert.strictEqual(info["Optional Deps"], "hunspell-en_US: spell checking\nlibnotify: notifications")
  const d = Packages.detail({ repo: "extra", name: "firefox", version: "1", description: "Browser", installed: false, installedVersion: "" }, info)
  assert.match(d.text, /Depends on:\ngtk3, libxt/)
  assert.ok(d.info.some(r => r.label === "Download size" && r.value === "80.00 MiB"))
})

test("command only takes checked package names", () => {
  assert.strictEqual(Packages.command("open", { repo: "extra", name: "firefox" }), "sudo pacman -S --noconfirm extra/firefox")
  assert.strictEqual(Packages.command("remove", { repo: "extra", name: "firefox" }), "sudo pacman -Rns firefox")
  assert.strictEqual(Packages.command("open", { repo: "extra", name: "x; rm -rf ~" }), "")
  assert.strictEqual(Packages.command("open", { repo: "extra", name: "-flag" }), "")
  assert.strictEqual(Packages.command("open", null), "")
})
