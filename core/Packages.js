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
var RESULT_LIMIT = 100
var INSTALLED_LIMIT = 100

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

// Marks installed AUR packages and explicit installs, and keeps installed
// packages found in no list (local builds, or AUR not loaded) as "local"
// rows, so every installed package can be found and removed.
function merge(repoPkgs, aurPkgs, foreign, explicit) {
  var out = repoPkgs.slice(), seen = {}
  var aurNames = {}
  for (var a = 0; a < (aurPkgs || []).length; a++) aurNames[aurPkgs[a].name] = true
  // The AUR objects are reused between merges (copying ~130k of them stalls
  // the shell), so their installed state is set fresh here every time.
  for (var i = 0; i < (aurPkgs || []).length; i++) {
    var p = aurPkgs[i]
    var has = !!foreign && Object.prototype.hasOwnProperty.call(foreign, p.name)
    p.installed = has
    p.installedVersion = has ? foreign[p.name] : ""
    p.explicit = false
    out.push(p)
  }
  Object.keys(foreign || {}).forEach(function(name) {
    if (aurNames[name]) return
    var local = pkg("local", name, foreign[name], "")
    local.installed = true
    local.installedVersion = foreign[name]
    out.push(local)
  })
  for (var k = 0; k < out.length; k++) {
    if (seen[out[k].name]) continue
    seen[out[k].name] = true
    if (out[k].installed && explicit && explicit[out[k].name]) out[k].explicit = true
  }
  return out
}

// Sync repos before the AUR, the AUR before local builds.
function sourceOrder(repo) { return repo === "aur" ? 1 : repo === "local" ? 2 : 0 }

// Repos in the order pacman.conf lists them (pacman -Ss keeps it), then AUR.
function repos(packages) {
  var out = [], seen = {}
  for (var i = 0; i < (packages || []).length; i++) {
    var r = packages[i].repo
    if (!seen[r]) { seen[r] = true; out.push(r) }
  }
  // Index as the tie-break: QML's sort isn't stable.
  return out.map(function(r, i) { return { r: r, i: i } }).sort(function(a, b) {
    return sourceOrder(a.r) - sourceOrder(b.r) || a.i - b.i
  }).map(function(x) { return x.r })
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

function rank(p, needle) {
  var name = p.lname
  var at = name.indexOf(needle)
  if (at === 0) return name.length === needle.length ? 0 : 1
  if (at > 0) {
    var c = name.charAt(at - 1)
    return c === "-" || c === "_" || c === "." ? 2 : 3
  }
  if (p.ldesc && p.ldesc.indexOf(needle) >= 0) return 4
  return -1
}

function statusMatches(p, status) {
  if (status === "installed") return p.installed
  if (status === "explicit") return p.explicit
  if (status === "available") return !p.installed
  return true
}

// Best `limit` matches plus the total count. The list can hold ~150k
// packages and this runs on the shell's UI thread for every keystroke, so it
// keeps a small sorted window instead of sorting every hit: a one-letter
// query matches tens of thousands of names.
function matchTop(packages, query, filter, limit) {
  var f = parseFilter(filter)
  var needle = String(query || "").trim().toLowerCase()
  var words = needle.split(/\s+/).filter(function(w) { return w })
  var max = limit > 0 ? limit : Infinity
  var top = [], total = 0
  var anyRepo = f.repo === "all", anyStatus = f.status === "all"
  var list = packages || []

  // With no query the list is alphabetical; with one, best match first. Same
  // name and score: a sync repo beats the AUR; then list order (pacman.conf).
  function before(a, b) {
    if (words.length) {
      if (a.score !== b.score) return a.score < b.score
      if (a.pkg.name.length !== b.pkg.name.length) return a.pkg.name.length < b.pkg.name.length
    }
    if (a.pkg.lname !== b.pkg.lname) return a.pkg.lname < b.pkg.lname
    var so = sourceOrder(a.pkg.repo) - sourceOrder(b.pkg.repo)
    if (so) return so < 0
    return a.i < b.i
  }

  for (var i = 0; i < list.length; i++) {
    var p = list[i]
    if (!anyRepo && p.repo !== f.repo) continue
    if (!anyStatus && !statusMatches(p, f.status)) continue
    var score = 0
    // Every word has to match; the ranks add up, so "python req" puts
    // python-requests above python-treq.
    for (var w = 0; score >= 0 && w < words.length; w++) {
      var r = rank(p, words[w])
      score = r < 0 ? -1 : score + r
    }
    if (score < 0) continue
    total++
    var hit = { pkg: p, score: score, i: i }
    if (top.length >= max && !before(hit, top[top.length - 1])) continue
    // Binary insert into the sorted window, then trim it.
    var lo = 0, hi = top.length
    while (lo < hi) {
      var mid = (lo + hi) >> 1
      if (before(top[mid], hit)) lo = mid + 1
      else hi = mid
    }
    top.splice(lo, 0, hit)
    if (top.length > max) top.pop()
  }
  return { rows: top.map(function(h) { return h.pkg }), total: total }
}

function matches(packages, query, filter) {
  return matchTop(packages, query, filter, 0).rows
}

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

function sections(packages, query, filter) {
  var f = parseFilter(filter)
  var needle = String(query || "").trim()
  // An empty search with no status picked lists what is installed: something
  // useful to scroll, and far fewer rows than every package there is.
  var effective = !needle && f.status === "all" ? "installed|" + f.repo : f.status + "|" + f.repo
  var limit = needle ? RESULT_LIMIT : INSTALLED_LIMIT
  var found = matchTop(packages, needle, effective, limit)
  var rows = found.rows.map(function(p) { return { candidate: candidate(p) } })
  if (!rows.length) return []
  var count = found.total > limit ? "first " + limit + " of " + found.total : String(found.total)
  var title = needle ? (found.total === 1 ? "1 package" : count + " packages") : filterLabel(effective) + " (" + count + ")"
  return [{ id: "packages", title: title, rows: rows }]
}

function index(packages) {
  var out = {}
  for (var i = 0; i < (packages || []).length; i++) {
    var p = packages[i]
    out[p.repo + "/" + p.name] = p
  }
  return out
}

function find(packages, id) {
  var key = String(id || "").replace(/^package:/, "")
  for (var i = 0; i < (packages || []).length; i++) {
    var p = packages[i]
    if (p.repo + "/" + p.name === key) return p
  }
  return null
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
  return { category: "text", text: text, image: "", color: "", info: rows }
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
    parseSearch: parseSearch, parseAurList: parseAurList, parseInfo: parseInfo, parseInstalled: parseInstalled, merge: merge,
    repos: repos, parseFilter: parseFilter, filterOptions: filterOptions, applyFilterOption: applyFilterOption,
    isActiveOption: isActiveOption, filterLabel: filterLabel,
    matches: matches, matchTop: matchTop, sections: sections, index: index, find: find, detail: detail, actionsFor: actionsFor, command: command
  }
}
