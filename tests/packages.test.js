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

function store() {
  return Packages.buildStore(SEARCH, AUR, Packages.parseInstalled("yay-bin 12.0-1\nmy-local-build 0.1-1\n"), { pacman: true, "yay-bin": true })
}

const keys = list => list.map(p => p.repo + "/" + p.name)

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

test("buildStore keeps one sorted line per package, with AUR, local and explicit installs", () => {
  const st = store()
  assert.strictEqual(st.count, 9)
  assert.deepStrictEqual(st.repos, ["core", "extra", "omarchy", "aur", "local"])
  assert.strictEqual(st.text.charAt(0), "\n")
  assert.strictEqual(st.text.length, st.lower.length)
  assert.deepStrictEqual(Packages.all(st).map(p => p.name), [
    "aether", "firefox", "firefox-developer-edition", "firefox-nightly", "my-local-build",
    "pacman", "python-pacman-mirrors", "spotify-launcher", "yay-bin"
  ])
  const yay = Packages.find(st, "package:aur/yay-bin")
  assert.strictEqual(yay.installed, true)
  assert.strictEqual(yay.explicit, true)
  assert.strictEqual(yay.installedVersion, "12.0-1")
  assert.strictEqual(Packages.find(st, "package:aur/spotify-launcher").version, "")
  assert.strictEqual(Packages.find(st, "package:local/my-local-build").installed, true)
  assert.strictEqual(Packages.find(st, "package:core/pacman").explicit, true)
  assert.strictEqual(Packages.find(st, "package:extra/firefox").explicit, false)
  assert.strictEqual(Packages.find(st, "package:core/firefox"), null)
  assert.strictEqual(Packages.find(st, "package:aur/bad;name"), null)
  assert.deepStrictEqual([st.counts["installed|all"], st.counts["explicit|all"], st.counts["available|aur"]], [4, 2, 2])
})

test("a sync repo sorts before the AUR for the same name, and tabs in descriptions are flattened", () => {
  const st = Packages.buildStore("extra/foo 1-1\n    has\ta tab", "aur foo 2-1\naur foo-bar 1-1", {}, {})
  assert.deepStrictEqual(keys(Packages.all(st)), ["extra/foo", "aur/foo", "aur/foo-bar"])
  assert.strictEqual(Packages.find(st, "package:extra/foo").description, "has a tab")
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
  const st = store()
  assert.deepStrictEqual(keys(Packages.matches(st, "firefox", "all|all")), ["extra/firefox", "aur/firefox-nightly", "extra/firefox-developer-edition"])
  assert.deepStrictEqual(keys(Packages.matches(st, "FireFox", "all|aur")), ["aur/firefox-nightly"])
  assert.deepStrictEqual(keys(Packages.matches(st, "firefox", "available|all")), ["aur/firefox-nightly", "extra/firefox-developer-edition"])
  assert.deepStrictEqual(keys(Packages.matches(st, "theme", "all|all")), ["omarchy/aether"])
  assert.deepStrictEqual(keys(Packages.matches(st, "firefox web", "all|all")), ["extra/firefox", "extra/firefox-developer-edition"])
  assert.deepStrictEqual(keys(Packages.matches(st, "", "explicit|all")), ["core/pacman", "aur/yay-bin"])
  assert.deepStrictEqual(keys(Packages.matches(st, "", "installed|aur")), ["aur/yay-bin"])
  // A word only in the version or flags columns is not a match.
  assert.deepStrictEqual(Packages.matches(st, "12.0", "all|all"), [])
})

test("matchTop keeps the best rows and counts every hit", () => {
  const text = Array.from({ length: 50 }, (_, i) => "extra/lib" + String(49 - i).padStart(2, "0") + " 1-1\n    x").join("\n")
  const st = Packages.buildStore(text, "", {}, {})
  const top = Packages.matchTop(st, "lib", "all|all", 3)
  assert.strictEqual(top.total, 50)
  assert.deepStrictEqual(top.rows.map(p => p.name), ["lib00", "lib01", "lib02"])
  const empty = Packages.matchTop(st, "", "available|all", 2)
  assert.strictEqual(empty.total, 50)
  assert.deepStrictEqual(empty.rows.map(p => p.name), ["lib00", "lib01"])
})

test("sections: empty search lists installed, rows carry no description, results are capped", () => {
  const st = store()
  const empty = Packages.sections(st, "", "all|all")
  assert.match(empty[0].title, /^Installed \(4\)$/)
  assert.deepStrictEqual(empty[0].rows.map(r => r.candidate.id), ["package:extra/firefox", "package:local/my-local-build", "package:core/pacman", "package:aur/yay-bin"])
  assert.ok(empty[0].rows.every(r => r.candidate.subtitle === ""))
  assert.strictEqual(Packages.sections(st, "", "available|omarchy")[0].rows[0].candidate.title, "aether")
  const many = Packages.buildStore(Array.from({ length: Packages.RESULT_LIMIT + 5 }, (_, i) => "extra/lib" + i + " 1-1\n    x").join("\n"), "", {}, {})
  const capped = Packages.sections(many, "lib", "all|all")
  assert.strictEqual(capped[0].rows.length, Packages.RESULT_LIMIT)
  assert.match(capped[0].title, new RegExp("of " + (Packages.RESULT_LIMIT + 5) + " "))
  assert.deepStrictEqual(Packages.sections(st, "zzz-none", "all|all"), [])
  assert.deepStrictEqual(Packages.sections(Packages.emptyStore(), "x", "all|all"), [])
})

test("actions follow what is installed", () => {
  const st = store()
  const ff = Packages.find(st, "package:extra/firefox")
  assert.deepStrictEqual(Packages.actionsFor(ff, null).map(a => a.title), ["Update Package", "Uninstall Package", "Copy Package Name"])
  const dev = Packages.find(st, "package:extra/firefox-developer-edition")
  assert.deepStrictEqual(Packages.actionsFor(dev, { URL: "https://mozilla.org" }).map(a => a.id), ["open", "copy-name", "open-url"])
  const local = Packages.find(st, "package:local/my-local-build")
  assert.deepStrictEqual(Packages.actionsFor(local, null).map(a => [a.id, a.shortcut]), [["remove", "↵"], ["copy-name", "Ctrl Shift C"]])
  // An AUR row's description and version come from yay -Si once loaded.
  const nightly = Packages.find(st, "package:aur/firefox-nightly")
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

test("command only takes checked package names", () => {
  const st = store()
  assert.strictEqual(Packages.command("open", Packages.find(st, "package:extra/firefox")), "sudo pacman -S --noconfirm extra/firefox")
  assert.strictEqual(Packages.command("open", Packages.find(st, "package:aur/spotify-launcher")), "yay -S --noconfirm aur/spotify-launcher")
  assert.strictEqual(Packages.command("remove", Packages.find(st, "package:aur/yay-bin")), "sudo pacman -Rns yay-bin")
  assert.strictEqual(Packages.command("remove", Packages.find(st, "package:aur/spotify-launcher")), "")
  assert.strictEqual(Packages.command("open", Packages.find(st, "package:local/my-local-build")), "")
  assert.strictEqual(Packages.command("open", { repo: "extra", name: "x; rm -rf ~" }), "")
  assert.strictEqual(Packages.command("open", { repo: "extra", name: "-flag" }), "")
  assert.strictEqual(Packages.command("open", { repo: "a b", name: "x" }), "")
  assert.strictEqual(Packages.command("open", null), "")
})

test("package-store.sh builds exactly what buildStore builds", { skip: !require("node:child_process").spawnSync("gawk", ["--version"]).stdout }, () => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-pkg-"))
  try {
    const qm = "yay-bin 12.0-1\nmy-local-build 0.1-1\n"
    fs.writeFileSync(path.join(dir, "ss"), SEARCH + "\nextra/tabbed 1-1\n    has\ta tab\n")
    fs.writeFileSync(path.join(dir, "qe"), "pacman\nyay-bin\n")
    fs.writeFileSync(path.join(dir, "qm"), qm)
    fs.writeFileSync(path.join(dir, "aur"), AUR + "\n")
    const run = require("node:child_process").spawnSync("bash", [path.join(__dirname, "..", "services", "package-store.sh")], {
      env: Object.assign({}, process.env, { OMACAST_PKG_FIXTURES: dir }), encoding: "utf8"
    })
    assert.strictEqual(run.status, 0, run.stderr)
    const fromScript = Packages.parseStore(run.stdout)
    const fromJs = Packages.buildStore(SEARCH + "\nextra/tabbed 1-1\n    has\ta tab\n", AUR, Packages.parseInstalled(qm), { pacman: true, "yay-bin": true })
    assert.strictEqual(fromScript.text, fromJs.text)
    assert.strictEqual(fromScript.lower, fromJs.lower)
    assert.deepStrictEqual(fromScript.repos, fromJs.repos)
    assert.deepStrictEqual(fromScript.counts, fromJs.counts)
    assert.strictEqual(fromScript.count, fromJs.count)
    // An empty qe/qm file must not shift the other inputs.
    fs.writeFileSync(path.join(dir, "qe"), "")
    fs.writeFileSync(path.join(dir, "qm"), "")
    const empty = Packages.parseStore(require("node:child_process").spawnSync("bash", [path.join(__dirname, "..", "services", "package-store.sh")], {
      env: Object.assign({}, process.env, { OMACAST_PKG_FIXTURES: dir }), encoding: "utf8"
    }).stdout)
    assert.strictEqual(empty.text, Packages.buildStore(SEARCH + "\nextra/tabbed 1-1\n    has\ta tab\n", AUR, {}, {}).text)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("parseStore rejects malformed output", () => {
  assert.strictEqual(Packages.parseStore("").count, 0)
  assert.strictEqual(Packages.parseStore("repos x\n\u0003\n\nabc\n").count, 0)
  assert.strictEqual(Packages.parseStore("count all|all 1\n\u0003\n\na\tb\n\u0003\n\nab\tb\n").count, 0)
})

test("the detail pane carries the full package name as its title", () => {
  const st = Packages.buildStore("", "aur a-really-long-package-name-that-the-list-row-elides-git 1-1", {}, {})
  const p = Packages.find(st, "package:aur/a-really-long-package-name-that-the-list-row-elides-git")
  assert.strictEqual(Packages.detail(p, null).title, "a-really-long-package-name-that-the-list-row-elides-git")
})
