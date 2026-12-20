// Packages [D]: omacast's own view over pacman's sync repos and the AUR, for
// installing, updating and removing, standing in for Omarchy's fzf pickers
// (omarchy-pkg-install, omarchy-pkg-aur-install, omarchy-pkg-remove).
//
// Sources, all read without any user text:
//   pacman -Ss       every sync package: "repo/name version [installed…]"
//                    then an indented description line
//   pacman -Qqe      names installed explicitly
//   pacman -Qm       installed packages from no sync repo (AUR or local builds)
//   yay -Sl aur      every AUR name: "aur name version" (no descriptions, so
//                    AUR rows match by name only)
// Details come from `pacman -Si` / `yay -Si` for the selected row. Installing
// and removing run in a terminal, because both need sudo (and yay must not run
// as root).
//
// The query never leaves this file: matching happens here, and the only text
// handed to another process is a package name taken from those lists and
// checked against NAME_PATTERN (CLAUDE.md rule 6).

var NAME_PATTERN = /^[A-Za-z0-9@_+][A-Za-z0-9@._+-]*$/
var RESULT_LIMIT = 20
var INSTALLED_LIMIT = 20

// Two independent filters in one dropdown, kept as "status|repo".
var DEFAULT_FILTER = "all|all"
var STATUSES = [
  { id: "all", title: "All statuses" },
  { id: "installed", title: "Installed" },
  { id: "explicit", title: "Explicitly installed" },
  { id: "available", title: "Not installed" }
]

function pkg(repo, name, version, description) {
  return {
    repo: repo, name: name, lname: name.toLowerCase(), version: version,
    description: description, ldesc: description.toLowerCase(),
    installed: false, installedVersion: "", explicit: false
  }
}

function parseSearch(text) {
  var out = []
  var lines = String(text || "").split("\n")
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i]
    if (!line || line.charAt(0) === " ") continue
    var m = /^([^\/\s]+)\/(\S+)\s+(\S+)(.*)$/.exec(line)
    if (!m || !NAME_PATTERN.test(m[2])) continue
    var desc = i + 1 < lines.length && lines[i + 1].charAt(0) === " " ? lines[i + 1].trim() : ""
    var p = pkg(m[1], m[2], m[3], desc)
    var installed = /\[installed(?::\s*([^\]]+))?\]/.exec(m[4])
    if (installed) { p.installed = true; p.installedVersion = (installed[1] || m[3]).trim() }
    out.push(p)
  }
  return out
}

function parseAurList(text) {
  var out = []
  String(text || "").split("\n").forEach(function(line) {
    var cols = line.trim().split(/\s+/)
    if (cols.length < 2 || cols[0] !== "aur" || !NAME_PATTERN.test(cols[1])) return
    var version = cols[2] && cols[2] !== "unknown-version" ? cols[2] : ""
    out.push(pkg("aur", cols[1], version, ""))
  })
  return out
}

// `pacman -Q` style "name version" lines → { name: version }.
function parseInstalled(text) {
  var out = {}
  String(text || "").split("\n").forEach(function(line) {
    var cols = line.trim().split(/\s+/)
    if (cols[0] && NAME_PATTERN.test(cols[0])) out[cols[0]] = cols[1] || ""
  })
  return out
}

// `pacman -Si` / `yay -Si` fields, keyed by label. Continuation lines
// (Optional Deps) are joined onto the field above them.
function parseInfo(text) {
  var info = {}, last = ""
  String(text || "").split("\n").forEach(function(line) {
    var m = /^([A-Za-z][A-Za-z -]*?)\s*:\s?(.*)$/.exec(line)
    if (m && line.charAt(0) !== " ") {
      last = m[1].trim()
      if (!(last in info)) info[last] = m[2].trim()
    } else if (last && line.trim()) {
      info[last] += "\n" + line.trim()
    }
  })
  return info
}

function parseFilter(filter) {
  var parts = String(filter || DEFAULT_FILTER).split("|")
  return { status: parts[0] || "all", repo: parts[1] || "all" }
}

function repoTitle(repo) { return repo === "aur" ? "AUR" : repo === "local" ? "Local / foreign" : repo }

function filterOptions(repoList) {
  return STATUSES.map(function(s) { return { id: "status:" + s.id, title: s.title, section: "status" } })
    .concat([{ id: "repo:all", title: "All repositories", section: "repo" }])
    .concat((repoList || []).map(function(r) { return { id: "repo:" + r, title: repoTitle(r), section: "repo" } }))
}

// Picking one option changes only its own half.
function applyFilterOption(filter, optionId) {
  var f = parseFilter(filter)
  var m = /^(status|repo):(.+)$/.exec(String(optionId || ""))
  if (!m) return f.status + "|" + f.repo
  if (m[1] === "status") f.status = m[2]
  else f.repo = m[2]
  return f.status + "|" + f.repo
}

function isActiveOption(filter, optionId) {
  var f = parseFilter(filter)
  return optionId === "status:" + f.status || optionId === "repo:" + f.repo
}

function filterLabel(filter) {
  var f = parseFilter(filter)
  var parts = []
  if (f.status !== "all") parts.push(STATUSES.filter(function(s) { return s.id === f.status })[0].title)
  if (f.repo !== "all") parts.push(repoTitle(f.repo))
  return parts.length ? parts.join(" · ") : "All Packages"
}

// ------------------------------------------------------------------ store
//
// The packages live in one string, not ~150k objects: the shell's garbage
// collector walks every live object on each run, so keeping the list as
// objects made every other search in the shell (the root search included)
// stall for hundreds of milliseconds once Packages had been opened. One line
// per package, sorted by name (then sync repos before the AUR), with "\n"
// before the first line and after every line:
//   name \t repo \t version \t flags \t installedVersion \t description
// flags: "i" installed, "e" explicitly installed, "-" neither. `lower` is the
// same text with ASCII letters lowered, so offsets line up between the two.
// Matching walks `lower` with indexOf; objects are made only for the rows
// shown.

function asciiLower(s) { return s.replace(/[A-Z]+/g, function(m) { return m.toLowerCase() }) }
function clean(s) { return String(s || "").replace(/[\t\n\r]+/g, " ") }

// Sync repos before the AUR, the AUR before local builds.
function sourceOrder(repo) { return repo === "aur" ? 1 : repo === "local" ? 2 : 0 }

function emptyStore() { return { text: "\n", lower: "\n", count: 0, repos: [], counts: {} } }

// repoText: `pacman -Ss`; aurText: `yay -Sl aur` (may be ""); foreign:
// `pacman -Qm` parsed; explicit: { name: true } from `pacman -Qqe`. Installed
// packages found in neither list (local builds, or the AUR not loaded) become
// "local" rows, so every installed package can be found and removed.
function buildStore(repoText, aurText, foreign, explicit) {
  foreign = foreign || {}
  explicit = explicit || {}
  var keyed = [], counts = {}, repoSeen = {}, repoOrder = [], aurNames = {}
  var n = 0
  function add(name, repo, version, installed, installedVersion, description) {
    var isExplicit = installed && !!explicit[name]
    var flags = (installed ? "i" : "") + (isExplicit ? "e" : "") || "-"
    if (!repoSeen[repo]) { repoSeen[repo] = true; repoOrder.push(repo) }
    // A sort key in front of the line lets the native sort do the work:
    // name, then source, then list order. \u0001 sorts below every name
    // character, so "abc" comes before "abc-def".
    keyed.push(name.toLowerCase() + "\u0001" + sourceOrder(repo) + "\u0001" + ("000000" + n++).slice(-7) + "\u0002"
      + name + "\t" + repo + "\t" + (version || "") + "\t" + flags + "\t" + (installedVersion || "") + "\t" + clean(description))
    var statuses = ["all", installed ? "installed" : "available"]
    if (isExplicit) statuses.push("explicit")
    for (var s = 0; s < statuses.length; s++) {
      counts[statuses[s] + "|all"] = (counts[statuses[s] + "|all"] || 0) + 1
      counts[statuses[s] + "|" + repo] = (counts[statuses[s] + "|" + repo] || 0) + 1
    }
  }
  parseSearch(repoText).forEach(function(p) { add(p.name, p.repo, p.version, p.installed, p.installedVersion, p.description) })
  String(aurText || "").split("\n").forEach(function(line) {
    var cols = line.trim().split(/\s+/)
    if (cols.length < 2 || cols[0] !== "aur" || !NAME_PATTERN.test(cols[1]) || aurNames[cols[1]]) return
    aurNames[cols[1]] = true
    var has = Object.prototype.hasOwnProperty.call(foreign, cols[1])
    add(cols[1], "aur", cols[2] && cols[2] !== "unknown-version" ? cols[2] : "", has, has ? foreign[cols[1]] : "", "")
  })
  Object.keys(foreign).forEach(function(name) {
    if (!aurNames[name] && NAME_PATTERN.test(name)) add(name, "local", foreign[name], true, foreign[name], "")
  })
  keyed.sort()
  var lines = keyed.map(function(k) { return k.slice(k.indexOf("\u0002") + 1) })
  var text = "\n" + lines.join("\n") + (lines.length ? "\n" : "")
  var repos = repoOrder.slice().sort(function(a, b) { return sourceOrder(a) - sourceOrder(b) || repoOrder.indexOf(a) - repoOrder.indexOf(b) })
  return { text: text, lower: asciiLower(text), count: lines.length, repos: repos, counts: counts }
}

// The output of services/package-store.sh, which builds the same store as
// buildStore in a separate process (buildStore's sort and joins froze the
// shell for seconds). Only indexOf and substring here: no per-package work.
function parseStore(output) {
  var out = String(output || "")
  var a = out.indexOf("\u0003\n")
  var b = a < 0 ? -1 : out.indexOf("\u0003\n", a + 2)
  if (a < 0 || b < 0) return emptyStore()
  var store = { text: out.substring(a + 2, b), lower: out.substring(b + 2), count: 0, repos: [], counts: {} }
  if (store.text.length !== store.lower.length || store.text.charAt(0) !== "\n") return emptyStore()
  out.substring(0, a).split("\n").forEach(function(line) {
    var cols = line.split(" ")
    if (cols[0] === "repos") store.repos = cols.slice(1).filter(function(r) { return r })
    else if (cols[0] === "count" && cols.length === 3) store.counts[cols[1]] = Number(cols[2]) || 0
  })
  store.count = store.counts["all|all"] || 0
  return store
}

function lineToPackage(line) {
  var f = line.split("\t")
  var p = pkg(f[1] || "", f[0] || "", f[2] || "", f[5] || "")
  p.installed = (f[3] || "").indexOf("i") >= 0
  p.explicit = (f[3] || "").indexOf("e") >= 0
  p.installedVersion = f[4] || ""
  return p
}

function find(store, id) {
  var key = String(id || "").replace(/^package:/, "")
  var slash = key.indexOf("/")
  if (!store || slash < 0) return null
  var at = store.text.indexOf("\n" + key.slice(slash + 1) + "\t" + key.slice(0, slash) + "\t")
  if (at < 0) return null
  return lineToPackage(store.text.substring(at + 1, store.text.indexOf("\n", at + 1)))
}

// Every package in the store, as objects: for tests and getAll, not for
// anything that runs while typing.
function all(store) {
  var t = store ? store.text : "\n"
  return t.length > 1 ? t.slice(1, -1).split("\n").map(lineToPackage) : []
}

function statusMatches(flags, status) {
  if (status === "installed") return flags.indexOf("i") >= 0
  if (status === "explicit") return flags.indexOf("e") >= 0
  if (status === "available") return flags.indexOf("i") < 0
  return true
}

function rank(lname, ldesc, needle) {
  var at = lname.indexOf(needle)
  if (at === 0) return lname.length === needle.length ? 0 : 1
  if (at > 0) {
    var c = lname.charAt(at - 1)
    return c === "-" || c === "_" || c === "." ? 2 : 3
  }
  if (ldesc && ldesc.indexOf(needle) >= 0) return 4
  return -1
}

// Best `limit` matches (0: all of them) plus the total count. With no query
// the list is alphabetical; with one, best match first, then the shorter
// name, then store order (name, sync repos before the AUR).
function matchTop(store, query, filter, limit) {
  store = store || emptyStore()
  var f = parseFilter(filter)
  var words = String(query || "").trim().toLowerCase().split(/\s+/).filter(function(w) { return w })
  var max = limit > 0 ? limit : Infinity
  var text = store.text, lower = store.lower
  var top = [], total = 0

  function wanted(repo, flags) {
    return (f.repo === "all" || repo === f.repo) && statusMatches(flags, f.status)
  }

  if (!words.length) {
    total = store.counts[f.status + "|" + f.repo] || 0
    for (var pos = 1; pos < text.length && top.length < max;) {
      var end = text.indexOf("\n", pos)
      var line = text.substring(pos, end)
      var t1 = line.indexOf("\t"), t2 = line.indexOf("\t", t1 + 1), t3 = line.indexOf("\t", t2 + 1), t4 = line.indexOf("\t", t3 + 1)
      if (wanted(line.substring(t1 + 1, t2), line.substring(t3 + 1, t4))) top.push(lineToPackage(line))
      pos = end + 1
    }
    return { rows: top, total: total }
  }

  // Walk the hits of the longest word: it has the fewest.
  var probe = words.slice().sort(function(a, b) { return b.length - a.length })[0]
  function before(a, b) { return a.score !== b.score ? a.score < b.score : a.len !== b.len ? a.len < b.len : a.start < b.start }
  var from = 0
  for (;;) {
    var hitAt = lower.indexOf(probe, from)
    if (hitAt < 0) break
    var start = lower.lastIndexOf("\n", hitAt) + 1
    var stop = lower.indexOf("\n", hitAt)
    from = stop + 1
    var cols = lower.substring(start, stop).split("\t")
    if (!wanted(cols[1], cols[3])) continue
    var score = 0
    for (var w = 0; score >= 0 && w < words.length; w++) {
      var r = rank(cols[0], cols[5], words[w])
      score = r < 0 ? -1 : score + r
    }
    if (score < 0) continue
    total++
    var hit = { score: score, len: cols[0].length, start: start, stop: stop }
    if (top.length >= max && !before(hit, top[top.length - 1])) continue
    var lo = 0, hi = top.length
    while (lo < hi) {
      var mid = (lo + hi) >> 1
      if (before(top[mid], hit)) lo = mid + 1
      else hi = mid
    }
    top.splice(lo, 0, hit)
    if (top.length > max) top.pop()
  }
  return { rows: top.map(function(h) { return lineToPackage(text.substring(h.start, h.stop)) }), total: total }
}

function matches(store, query, filter) { return matchTop(store, query, filter, 0).rows }

function candidate(p) {
  return {
    id: "package:" + p.repo + "/" + p.name, type: "command", kind: "package",
    // The description is in the detail pane, not on the row.
    title: p.name, subtitle: "",
    // The repo always shows (the same name can be in more than one).
    typeLabel: repoTitle(p.repo),
    checked: p.installed,
    glyph: "", // nf-fa-archive; the row's ✓ marks what is installed
    rootSearch: { when: "always" }
  }
}

function sections(store, query, filter) {
  var f = parseFilter(filter)
  var needle = String(query || "").trim()
  // An empty search with no status picked lists what is installed: something
  // useful to scroll, and far fewer rows than every package there is.
  var effective = !needle && f.status === "all" ? "installed|" + f.repo : f.status + "|" + f.repo
  var limit = needle ? RESULT_LIMIT : INSTALLED_LIMIT
  var found = matchTop(store, needle, effective, limit)
  var rows = found.rows.map(function(p) { return { candidate: candidate(p) } })
  if (!rows.length) return []
  var count = found.total > limit ? "first " + limit + " of " + found.total : String(found.total)
  var title = needle ? (found.total === 1 ? "1 package" : count + " packages") : filterLabel(effective) + " (" + count + ")"
  return [{ id: "packages", title: title, rows: rows }]
}

function latestVersion(p, info) { return p.version || (info && info["Version"]) || "" }

function detail(p, info) {
  var rows = []
  function add(label, value) { if (value && value !== "None") rows.push({ label: label, value: String(value) }) }
  var latest = latestVersion(p, info)
  add("Repository", repoTitle(p.repo))
  add("Version", latest)
  if (p.installed) {
    var how = p.explicit ? "Yes, explicitly" : "Yes, as a dependency"
    add("Installed", latest && p.installedVersion !== latest ? p.installedVersion + " (update available)" : how)
  }
  if (info) {
    add("Download size", info["Download Size"])
    add("Installed size", info["Installed Size"])
    add("Licenses", info["Licenses"])
    add("Groups", info["Groups"])
    add("Maintainer", p.repo === "aur" ? info["Maintainer"] : "")
    add("Votes", p.repo === "aur" ? info["Votes"] : "")
    add("URL", info["URL"])
    add("Build date", info["Build Date"])
    add("Last modified", p.repo === "aur" ? info["Last Modified"] : "")
  }
  var text = p.description || (info && info["Description"]) || ""
  if (info) {
    var deps = info["Depends On"]
    if (deps && deps !== "None") text += "\n\nDepends on:\n" + deps.split(/\s{2,}|\n/).filter(function(d) { return d }).join(", ")
    var opt = info["Optional Deps"]
    if (opt && opt !== "None") text += "\n\nOptional:\n" + opt
  } else {
    text += (text ? "\n\n" : "") + "Loading details…"
  }
  // The full name as the pane's title: a long one is elided in the list.
  return { category: "text", title: p.name, text: text, image: "", color: "", info: rows }
}

function actionsFor(p, info) {
  var list = []
  if (p.installed) {
    var latest = latestVersion(p, info)
    if (p.repo === "local") {
      // Not in any repo or the AUR list: nothing to install from.
    } else if (latest && p.installedVersion !== latest) {
      list.push({ id: "open", title: "Update Package", shortcut: "↵", section: "primary", icon: "" })
    } else {
      list.push({ id: "open", title: "Reinstall Package", shortcut: "↵", section: "primary", icon: "" })
    }
    list.push({ id: "remove", title: "Uninstall Package", shortcut: list.length ? "Ctrl X" : "↵", section: "primary", icon: "" })
  } else {
    list.push({ id: "open", title: "Install Package", shortcut: "↵", section: "primary", icon: "" })
  }
  list.push({ id: "copy-name", title: "Copy Package Name", shortcut: "Ctrl Shift C", section: "copy", icon: "" })
  if (info && info["URL"] && /^https?:\/\//.test(info["URL"]))
    list.push({ id: "open-url", title: "Open Homepage", shortcut: "Ctrl O", section: "copy", icon: "" })
  return list
}

// The shell command run in Omarchy's presentation terminal. Only a checked
// package name goes in. Installs match omarchy-pkg-install and
// omarchy-pkg-aur-install (--noconfirm); removal keeps pacman's own prompt,
// so its list of what goes is read first.
function command(action, p) {
  if (!p || !NAME_PATTERN.test(p.name) || !NAME_PATTERN.test(p.repo)) return ""
  if (action === "remove") return p.installed ? "sudo pacman -Rns " + p.name : ""
  if (p.repo === "local") return ""
  if (p.repo === "aur") return "yay -S --noconfirm aur/" + p.name
  return "sudo pacman -S --noconfirm " + p.repo + "/" + p.name
}

if (typeof module !== "undefined") {
  module.exports = {
    NAME_PATTERN: NAME_PATTERN, RESULT_LIMIT: RESULT_LIMIT, INSTALLED_LIMIT: INSTALLED_LIMIT,
    DEFAULT_FILTER: DEFAULT_FILTER, STATUSES: STATUSES,
    parseSearch: parseSearch, parseAurList: parseAurList, parseInfo: parseInfo, parseInstalled: parseInstalled,
    buildStore: buildStore, parseStore: parseStore, emptyStore: emptyStore, all: all, parseFilter: parseFilter, filterOptions: filterOptions, applyFilterOption: applyFilterOption,
    isActiveOption: isActiveOption, filterLabel: filterLabel,
    matches: matches, matchTop: matchTop, sections: sections, find: find, detail: detail, actionsFor: actionsFor, command: command
  }
}
