// Install Package [D]: omacast's own view over the sync repos, standing in for
// Omarchy's fzf picker (omarchy-pkg-install). The list is `pacman -Ss` with no
// pattern, which prints every package in the sync databases as
//   repo/name version [installed]      (or [installed: other-version])
//       description
// Details come from `pacman -Si <name>`. Installing and removing run pacman in
// a terminal, because both need sudo.
//
// The query never leaves this file: matching happens here, and the only text
// handed to another process is a package name taken from pacman's own list
// and checked against NAME_PATTERN (CLAUDE.md rule 6).

var NAME_PATTERN = /^[a-z0-9@_+][a-z0-9@._+-]*$/
var RESULT_LIMIT = 200
var INSTALLED_LIMIT = 300

var FILTERS = [
  { id: "all", title: "All Packages" },
  { id: "installed", title: "Installed" },
  { id: "available", title: "Not Installed" }
]

function parseSearch(text) {
  var out = []
  var lines = String(text || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i]
    if (!line || line.charAt(0) === " ") continue
    var m = /^([^\/\s]+)\/(\S+)\s+(\S+)(.*)$/.exec(line)
    if (!m || !NAME_PATTERN.test(m[2])) continue
    var rest = m[4]
    var desc = i + 1 < lines.length && lines[i + 1].charAt(0) === " " ? lines[i + 1].trim() : ""
    var installed = /\[installed(?::\s*([^\]]+))?\]/.exec(rest)
    var groups = /\(([^)]*)\)/.exec(rest)
    out.push({
      repo: m[1],
      name: m[2],
      version: m[3],
      description: desc,
      installed: !!installed,
      installedVersion: installed ? (installed[1] || m[3]).trim() : "",
      groups: groups ? groups[1].trim() : ""
    })
  }
  return out
}

// `pacman -Si` fields, keyed by label. Continuation lines (Optional Deps)
// are joined onto the field above them.
function parseInfo(text) {
  var info = {}, last = ""
  String(text || "").split("\n").forEach(function(line) {
    var m = /^([A-Za-z][A-Za-z ]*?)\s*:\s?(.*)$/.exec(line)
    if (m && line.charAt(0) !== " ") {
      last = m[1].trim()
      if (!(last in info)) info[last] = m[2].trim()
    } else if (last && line.trim()) {
      info[last] += "\n" + line.trim()
    }
  })
  return info
}

function rank(pkg, needle) {
  var name = pkg.name
  if (name === needle) return 0
  if (name.indexOf(needle) === 0) return 1
  var at = name.indexOf(needle)
  if (at > 0) return /[-_.]/.test(name.charAt(at - 1)) ? 2 : 3
  if (pkg.description.toLowerCase().indexOf(needle) >= 0) return 4
  return -1
}

function matches(packages, query, filter) {
  var needle = String(query || "").trim().toLowerCase()
  var words = needle.split(/\s+/).filter(function(w) { return w })
  var want = filter === "installed" ? true : filter === "available" ? false : null
  var hits = []
  for (var i = 0; i < (packages || []).length; i++) {
    var p = packages[i]
    if (want !== null && p.installed !== want) continue
    if (!words.length) { hits.push({ pkg: p, score: 0 }); continue }
    // Every word has to match; the ranks add up, so "python req" puts
    // python-requests above python-treq.
    var score = 0
    for (var w = 0; score >= 0 && w < words.length; w++) {
      var r = rank(p, words[w])
      score = r < 0 ? -1 : score + r
    }
    if (score >= 0) hits.push({ pkg: p, score: score })
  }
  function byName(a, b) { return a.pkg.name < b.pkg.name ? -1 : a.pkg.name > b.pkg.name ? 1 : 0 }
  // With no query the list is alphabetical; with one, best match first.
  hits.sort(words.length ? function(a, b) { return a.score - b.score || a.pkg.name.length - b.pkg.name.length || byName(a, b) } : byName)
  return hits.map(function(h) { return h.pkg })
}

function candidate(p) {
  return {
    id: "package:" + p.repo + "/" + p.name, type: "command", kind: "package",
    title: p.name, subtitle: p.description,
    // The repo always shows: the same name can be in more than one.
    typeLabel: p.repo,
    checked: p.installed,
    glyph: "\uf187", // nf-fa-archive; the row's ✓ marks what is installed
    rootSearch: { when: "always" }
  }
}

function sections(packages, query, filter) {
  var needle = String(query || "").trim()
  // An empty search lists what is installed: something useful to scroll, and
  // far fewer rows than the whole repo.
  var hits = matches(packages, needle, needle ? filter : (filter === "available" ? "available" : "installed"))
  var limit = needle ? RESULT_LIMIT : INSTALLED_LIMIT
  var rows = hits.slice(0, limit).map(function(p) { return { candidate: candidate(p) } })
  if (!rows.length) return []
  var title = needle
    ? (hits.length > limit ? "Top " + limit + " of " + hits.length + " packages" : hits.length + (hits.length === 1 ? " package" : " packages"))
    : (filter === "available" ? "Not installed" : "Installed") + (hits.length > limit ? " (first " + limit + " of " + hits.length + ")" : " (" + hits.length + ")")
  return [{ id: "packages", title: title, rows: rows }]
}

function find(packages, id) {
  var key = String(id || "").replace(/^package:/, "")
  for (var i = 0; i < (packages || []).length; i++) {
    var p = packages[i]
    if (p.repo + "/" + p.name === key) return p
  }
  return null
}

function detail(pkg, info) {
  var rows = []
  function add(label, value) { if (value && value !== "None") rows.push({ label: label, value: String(value) }) }
  add("Repository", pkg.repo)
  add("Version", pkg.version)
  if (pkg.installed) add("Installed", pkg.installedVersion !== pkg.version ? pkg.installedVersion + " (update available)" : "Yes")
  if (info) {
    add("Download size", info["Download Size"])
    add("Installed size", info["Installed Size"])
    add("Licenses", info["Licenses"])
    add("Groups", info["Groups"])
    add("URL", info["URL"])
    add("Build date", info["Build Date"])
  }
  var text = pkg.description
  if (info) {
    var deps = info["Depends On"]
    if (deps && deps !== "None") text += "\n\nDepends on:\n" + deps.split(/\s{2,}/).join(", ")
    var opt = info["Optional Deps"]
    if (opt && opt !== "None") text += "\n\nOptional:\n" + opt
  } else {
    text += "\n\nLoading details…"
  }
  return { category: "text", text: text, image: "", color: "", info: rows }
}

function actionsFor(pkg, info) {
  var list = []
  if (pkg.installed) {
    if (pkg.installedVersion && pkg.installedVersion !== pkg.version)
      list.push({ id: "open", title: "Update Package", shortcut: "↵", section: "primary", icon: "" })
    else list.push({ id: "open", title: "Reinstall Package", shortcut: "↵", section: "primary", icon: "" })
    list.push({ id: "remove", title: "Uninstall Package", shortcut: "Ctrl X", section: "primary", icon: "" })
  } else {
    list.push({ id: "open", title: "Install Package", shortcut: "↵", section: "primary", icon: "" })
  }
  list.push({ id: "copy-name", title: "Copy Package Name", shortcut: "Ctrl Shift C", section: "copy", icon: "" })
  if (info && info["URL"] && /^https?:\/\//.test(info["URL"]))
    list.push({ id: "open-url", title: "Open Homepage", shortcut: "Ctrl O", section: "copy", icon: "" })
  return list
}

// The shell command run in Omarchy's presentation terminal. Only a checked
// package name goes in. Install matches omarchy-pkg-install (--noconfirm);
// removal keeps pacman's own prompt, so its list of what goes is read first.
function command(action, pkg) {
  if (!pkg || !NAME_PATTERN.test(pkg.name)) return ""
  if (action === "remove") return "sudo pacman -Rns " + pkg.name
  return "sudo pacman -S --noconfirm " + pkg.repo + "/" + pkg.name
}

if (typeof module !== "undefined") {
  module.exports = {
    NAME_PATTERN: NAME_PATTERN, RESULT_LIMIT: RESULT_LIMIT, INSTALLED_LIMIT: INSTALLED_LIMIT, FILTERS: FILTERS,
    parseSearch: parseSearch, parseInfo: parseInfo, matches: matches, sections: sections, find: find,
    detail: detail, actionsFor: actionsFor, command: command
  }
}
