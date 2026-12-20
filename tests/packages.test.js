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

const AUR = [
  "aur spotify-launcher unknown-version",
  "aur yay-bin 12.0-1",
  "aur firefox-nightly unknown-version",
  "aur bad;name 1"
].join("\n")

function all() {
  return Packages.merge(
    Packages.parseSearch(SEARCH),
    Packages.parseAurList(AUR),
    Packages.parseInstalled("yay-bin 12.0-1\nmy-local-build 0.1-1\n"),
    { pacman: true, "yay-bin": true }
  )
}

const names = list => list.map(p => p.repo + "/" + p.name)

test("parseSearch reads repo, name, version, description and installed state", () => {
  const pkgs = Packages.parseSearch(SEARCH)
  assert.deepStrictEqual(pkgs.map(p => p.name), ["pacman", "firefox", "firefox-developer-edition", "python-pacman-mirrors", "aether"])
  assert.strictEqual(pkgs[0].repo, "core")
  assert.strictEqual(pkgs[0].installed, true)
  assert.strictEqual(pkgs[0].installedVersion, "7.1.0-4")
  assert.strictEqual(pkgs[0].description, "A library-based package manager with dependency support")
  assert.strictEqual(pkgs[1].installedVersion, "145.0-1")
  assert.strictEqual(pkgs[2].installed, false)
})

test("merge adds AUR and local packages and marks explicit installs", () => {
  const pkgs = all()
  assert.deepStrictEqual(Packages.repos(pkgs), ["core", "extra", "omarchy", "aur", "local"])
  const yay = Packages.find(pkgs, "package:aur/yay-bin")
  assert.strictEqual(yay.installed, true)
  assert.strictEqual(yay.explicit, true)
  assert.strictEqual(Packages.find(pkgs, "package:aur/spotify-launcher").version, "")
  const local = Packages.find(pkgs, "package:local/my-local-build")
  assert.strictEqual(local.installed, true)
  assert.strictEqual(Packages.find(pkgs, "package:core/pacman").explicit, true)
  assert.strictEqual(Packages.find(pkgs, "package:extra/firefox").explicit, false)
  assert.ok(!pkgs.some(p => p.name === "bad;name"))
})

test("the two filters combine and change independently", () => {
  assert.strictEqual(Packages.applyFilterOption("all|all", "status:installed"), "installed|all")
  assert.strictEqual(Packages.applyFilterOption("installed|all", "repo:aur"), "installed|aur")
  assert.strictEqual(Packages.applyFilterOption("installed|aur", "status:all"), "all|aur")
  assert.strictEqual(Packages.applyFilterOption("installed|aur", "bogus"), "installed|aur")
  assert.strictEqual(Packages.filterLabel("all|all"), "All Packages")
  assert.strictEqual(Packages.filterLabel("installed|aur"), "Installed · AUR")
  assert.strictEqual(Packages.filterLabel("all|extra"), "extra")
  assert.ok(Packages.isActiveOption("installed|aur", "status:installed"))
  assert.ok(Packages.isActiveOption("installed|aur", "repo:aur"))
  assert.ok(!Packages.isActiveOption("installed|aur", "repo:all"))
  const opts = Packages.filterOptions(["core", "aur"])
  assert.deepStrictEqual(opts.map(o => o.id), ["status:all", "status:installed", "status:explicit", "status:available", "repo:all", "repo:core", "repo:aur"])
  assert.deepStrictEqual([...new Set(opts.map(o => o.section))], ["status", "repo"])
})

test("matches ranks names first and filters by status and repo", () => {
  const pkgs = all()
  assert.deepStrictEqual(names(Packages.matches(pkgs, "firefox", "all|all")), ["extra/firefox", "aur/firefox-nightly", "extra/firefox-developer-edition"])
  assert.deepStrictEqual(names(Packages.matches(pkgs, "firefox", "all|aur")), ["aur/firefox-nightly"])
  assert.deepStrictEqual(names(Packages.matches(pkgs, "firefox", "available|all")), ["aur/firefox-nightly", "extra/firefox-developer-edition"])
  assert.deepStrictEqual(names(Packages.matches(pkgs, "theme", "all|all")), ["omarchy/aether"])
  assert.deepStrictEqual(names(Packages.matches(pkgs, "firefox web", "all|all")), ["extra/firefox", "extra/firefox-developer-edition"])
  assert.deepStrictEqual(names(Packages.matches(pkgs, "", "explicit|all")), ["core/pacman", "aur/yay-bin"])
  assert.deepStrictEqual(names(Packages.matches(pkgs, "", "installed|aur")), ["aur/yay-bin"])
})

test("sections: empty search lists installed, rows carry no description, results are capped", () => {
  const pkgs = all()
  const empty = Packages.sections(pkgs, "", "all|all")
  assert.match(empty[0].title, /^Installed \(4\)$/)
  assert.deepStrictEqual(empty[0].rows.map(r => r.candidate.id), ["package:extra/firefox", "package:local/my-local-build", "package:core/pacman", "package:aur/yay-bin"])
  assert.ok(empty[0].rows.every(r => r.candidate.subtitle === ""))
  assert.strictEqual(Packages.sections(pkgs, "", "available|omarchy")[0].rows[0].candidate.title, "aether")
  const many = []
  for (let i = 0; i < Packages.RESULT_LIMIT + 5; i++) many.push(Packages.parseSearch("extra/lib" + i + " 1-1\n    x")[0])
  const capped = Packages.sections(many, "lib", "all|all")
  assert.strictEqual(capped[0].rows.length, Packages.RESULT_LIMIT)
  assert.match(capped[0].title, new RegExp("of " + (Packages.RESULT_LIMIT + 5) + " "))
  assert.deepStrictEqual(Packages.sections(pkgs, "zzz-none", "all|all"), [])
})

test("actions follow what is installed", () => {
  const pkgs = all()
  const ff = Packages.find(pkgs, "package:extra/firefox")
  assert.deepStrictEqual(Packages.actionsFor(ff, null).map(a => a.title), ["Update Package", "Uninstall Package", "Copy Package Name"])
  const dev = Packages.find(pkgs, "package:extra/firefox-developer-edition")
  assert.deepStrictEqual(Packages.actionsFor(dev, { URL: "https://mozilla.org" }).map(a => a.id), ["open", "copy-name", "open-url"])
  const local = Packages.find(pkgs, "package:local/my-local-build")
  assert.deepStrictEqual(Packages.actionsFor(local, null).map(a => [a.id, a.shortcut]), [["remove", "↵"], ["copy-name", "Ctrl Shift C"]])
  // An AUR row's version comes from yay -Si once it is loaded.
  const nightly = Packages.find(pkgs, "package:aur/firefox-nightly")
  assert.strictEqual(Packages.detail(nightly, { Version: "150.0a1-1", Description: "Nightly" }).text.split("\n")[0], "Nightly")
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
  assert.strictEqual(info.URL, "https://www.mozilla.org/firefox/")
  assert.strictEqual(info["Optional Deps"], "hunspell-en_US: spell checking\nlibnotify: notifications")
  const d = Packages.detail(Packages.parseSearch("extra/firefox 1-1\n    Browser")[0], info)
  assert.match(d.text, /Depends on:\ngtk3, libxt/)
  assert.ok(d.info.some(r => r.label === "Download size" && r.value === "80.00 MiB"))
})

test("command only takes checked package names", () => {
  const pkgs = all()
  assert.strictEqual(Packages.command("open", Packages.find(pkgs, "package:extra/firefox")), "sudo pacman -S --noconfirm extra/firefox")
  assert.strictEqual(Packages.command("open", Packages.find(pkgs, "package:aur/spotify-launcher")), "yay -S --noconfirm aur/spotify-launcher")
  assert.strictEqual(Packages.command("remove", Packages.find(pkgs, "package:aur/yay-bin")), "sudo pacman -Rns yay-bin")
  assert.strictEqual(Packages.command("remove", Packages.find(pkgs, "package:aur/spotify-launcher")), "")
  assert.strictEqual(Packages.command("open", Packages.find(pkgs, "package:local/my-local-build")), "")
  assert.strictEqual(Packages.command("open", { repo: "extra", name: "x; rm -rf ~" }), "")
  assert.strictEqual(Packages.command("open", { repo: "extra", name: "-flag" }), "")
  assert.strictEqual(Packages.command("open", { repo: "a b", name: "x" }), "")
  assert.strictEqual(Packages.command("open", null), "")
})

test("parseInfo reads yay -Si: hyphenated labels and wrapped dependencies", () => {
  const info = Packages.parseInfo([
    "Repository                    : aur",
    "Votes                         : 16",
    "Out-of-date                   : No",
    "Depends On                    : glibc  java-runtime",
    "                                libxi  freetype2"
  ].join("\n"))
  assert.strictEqual(info.Votes, "16")
  assert.strictEqual(info["Out-of-date"], "No")
  const d = Packages.detail(Packages.parseAurList("aur x 1-1")[0], info)
  assert.match(d.text, /Depends on:\nglibc, java-runtime, libxi, freetype2/)
})

test("merge resets reused AUR objects", () => {
  const aur = Packages.parseAurList("aur foo 1-1\naur bar 1-1")
  Packages.merge([], aur, { foo: "1-1" }, { foo: true })
  assert.strictEqual(aur[0].installed, true)
  assert.strictEqual(aur[0].explicit, true)
  Packages.merge([], aur, {}, {})
  assert.strictEqual(aur[0].installed, false)
  assert.strictEqual(aur[0].explicit, false)
})

test("matchTop keeps the best rows and counts every hit", () => {
  const pkgs = Packages.parseSearch(Array.from({ length: 50 }, (_, i) => "extra/lib" + String(49 - i).padStart(2, "0") + " 1-1\n    x").join("\n"))
  const top = Packages.matchTop(pkgs, "lib", "all|all", 3)
  assert.strictEqual(top.total, 50)
  assert.deepStrictEqual(top.rows.map(p => p.name), ["lib00", "lib01", "lib02"])
  assert.deepStrictEqual(Packages.matches(pkgs, "lib", "all|all").slice(0, 3).map(p => p.name), ["lib00", "lib01", "lib02"])
})
