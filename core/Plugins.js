// Plugins [D]: omacast's own view over Omarchy's shell plugins, for enabling,
// disabling, cloning and removing them, standing in for Omarchy's pickers
// (omarchy-menu-plugin enable|disable|clone|remove).
//
// The list comes from services/plugin-list.sh: Omarchy's catalog (every
// manifest), the shell's own state (omarchy-plugin-list --json: enabled,
// active, canDisable, clonedFrom) and a few manifest fields the catalog
// leaves out. About forty plugins, so plain objects are fine here.
//
// The query never leaves this file. The only text handed to another process
// is a plugin id from that list, checked against ID_PATTERN.

var ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
// omacast itself: disabling or removing it from inside would close the
// launcher mid-action, so those are left to the Omarchy menu.
var SELF_ID = "typecraft.omacast"

// Two independent filters in one dropdown, kept as "status|source".
var DEFAULT_FILTER = "all|all"
var STATUSES = [
  { id: "all", title: "All statuses" },
  { id: "enabled", title: "Enabled" },
  { id: "disabled", title: "Disabled" }
]
var SOURCES = [
  { id: "all", title: "All sources" },
  { id: "omarchy", title: "Omarchy" },
  { id: "user", title: "Installed by you" }
]

var KIND_TITLES = {
  "bar-widget": "Bar widget", "bar": "Bar", "overlay": "Overlay", "panel": "Panel",
  "service": "Service", "launcher": "Launcher"
}

function str(v) { return typeof v === "string" ? v : v === undefined || v === null ? "" : String(v) }

function normalize(p) {
  return {
    id: str(p.id), name: str(p.name) || str(p.id), description: str(p.description),
    kinds: Array.isArray(p.kinds) ? p.kinds.map(str) : [],
    firstParty: !!p.firstParty, enabled: !!p.enabled, active: !!p.active,
    canDisable: p.canDisable !== false, clonedFrom: str(p.clonedFrom),
    sourceDir: str(p.sourceDir), version: str(p.version), author: str(p.author),
    license: str(p.license), url: str(p.url), widgetDescription: str(p.widgetDescription)
  }
}

// plugin-list.sh prints one JSON array. Anything else is an empty list.
function parseList(text) {
  var raw
  try { raw = JSON.parse(String(text || "").trim() || "[]") } catch (e) { return [] }
  if (!Array.isArray(raw)) return []
  var list = raw.map(normalize).filter(function(p) { return ID_PATTERN.test(p.id) })
  // Sorted by name; the index keeps it stable (QML's sort isn't).
  var keyed = list.map(function(p, i) { return { p: p, k: p.name.toLowerCase(), i: i } })
  keyed.sort(function(a, b) { return a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i })
  return keyed.map(function(x) { return x.p })
}

function parseFilter(filter) {
  var parts = str(filter || DEFAULT_FILTER).split("|")
  var status = STATUSES.some(function(s) { return s.id === parts[0] }) ? parts[0] : "all"
  var source = SOURCES.some(function(s) { return s.id === parts[1] }) ? parts[1] : "all"
  return { status: status, source: source }
}

function filterOptions() {
  return STATUSES.map(function(s) { return { id: "status:" + s.id, title: s.title, section: "status" } })
    .concat(SOURCES.map(function(s) { return { id: "source:" + s.id, title: s.title, section: "source" } }))
}

// Picking one option changes only its own half.
function applyFilterOption(filter, optionId) {
  var f = parseFilter(filter)
  var m = /^(status|source):(.+)$/.exec(str(optionId))
  if (m && m[1] === "status") f.status = parseFilter(m[2] + "|all").status
  else if (m) f.source = parseFilter("all|" + m[2]).source
  return f.status + "|" + f.source
}

function isActiveOption(filter, optionId) {
  var f = parseFilter(filter)
  return optionId === "status:" + f.status || optionId === "source:" + f.source
}

function filterLabel(filter) {
  var f = parseFilter(filter)
  var parts = []
  if (f.status !== "all") parts.push(STATUSES.filter(function(s) { return s.id === f.status })[0].title)
  if (f.source !== "all") parts.push(SOURCES.filter(function(s) { return s.id === f.source })[0].title)
  return parts.length ? parts.join(" · ") : "All Plugins"
}

function passes(p, f) {
  if (f.status === "enabled" && !p.enabled) return false
  if (f.status === "disabled" && p.enabled) return false
  if (f.source === "omarchy" && !p.firstParty) return false
  if (f.source === "user" && p.firstParty) return false
  return true
}

// exact > prefix > word start > substring (name or id) > description; -1 none.
function score(p, word) {
  var name = p.name.toLowerCase(), id = p.id.toLowerCase()
  if (name === word || id === word) return 5
  if (name.indexOf(word) === 0) return 4
  if ((" " + name).indexOf(" " + word) >= 0 || ("." + id).indexOf("." + word) >= 0) return 3
  if (name.indexOf(word) >= 0 || id.indexOf(word) >= 0) return 2
  if (p.description.toLowerCase().indexOf(word) >= 0) return 1
  return -1
}

function matches(list, query, filter) {
  var f = parseFilter(filter)
  var words = str(query).toLowerCase().split(/\s+/).filter(function(w) { return w })
  var out = []
  ;(list || []).forEach(function(p, i) {
    if (!passes(p, f)) return
    var total = 0
    for (var w = 0; w < words.length; w++) {
      var s = score(p, words[w])
      if (s < 0) return
      total += s
    }
    out.push({ p: p, s: total, i: i })
  })
  if (words.length) out.sort(function(a, b) { return b.s - a.s || a.i - b.i })
  return out.map(function(x) { return x.p })
}

function sourceTitle(p) { return p.firstParty ? "Omarchy" : "User" }

function candidate(p) {
  return {
    id: "plugin:" + p.id, type: "command", kind: "plugin",
    // The description is in the detail pane, not on the row.
    title: p.name, subtitle: "",
    typeLabel: sourceTitle(p),
    checked: p.enabled,
    glyph: "\uf1e6", // nf-fa-plug; the row's ✓ marks what is enabled
    rootSearch: { when: "always" }
  }
}

function sections(list, query, filter) {
  var found = matches(list, query, filter)
  if (!found.length) return []
  var needle = str(query).trim()
  var title = needle ? (found.length === 1 ? "1 plugin" : found.length + " plugins")
    : filterLabel(filter) + " (" + found.length + ")"
  return [{ id: "plugins", title: title, rows: found.map(function(p) { return { candidate: candidate(p) } }) }]
}

function find(list, id) {
  var want = str(id).replace(/^plugin:/, "")
  return (list || []).filter(function(p) { return p.id === want })[0] || null
}

function isCloned(list, p) {
  return (list || []).some(function(o) { return o.clonedFrom === p.id })
}

function kindsTitle(p) {
  return p.kinds.map(function(k) { return KIND_TITLES[k] || k }).join(", ")
}

function detail(p, list) {
  var rows = []
  function add(label, value) { if (value) rows.push({ label: label, value: String(value) }) }
  add("ID", p.id)
  add("Status", (p.enabled ? "Enabled" : "Disabled") + (p.active ? ", running" : ""))
  add("Source", p.firstParty ? "Omarchy" : p.clonedFrom ? "Clone of " + p.clonedFrom : "Installed by you")
  if (p.firstParty && isCloned(list, p)) add("Cloned", "Yes, your copy replaces it")
  add("Kinds", kindsTitle(p))
  add("Version", p.version)
  add("Author", p.author)
  add("License", p.license)
  add("URL", p.url)
  add("Folder", p.sourceDir)
  var text = p.description || "No description."
  if (p.widgetDescription && p.widgetDescription !== p.description) text += "\n\nBar widget:\n" + p.widgetDescription
  if (!p.canDisable) text += "\n\nOmarchy needs this plugin; it can't be disabled."
  if (p.id === SELF_ID) text += "\n\nThis is omacast. Disable or remove it from the Omarchy menu."
  return { category: "text", title: p.name, text: text, image: "", color: "", info: rows }
}

function canToggle(p) { return p.id !== SELF_ID && (!p.enabled || p.canDisable) }
function canRemove(p) { return p.id !== SELF_ID && !p.firstParty }
function canClone(p, list) { return p.firstParty && !isCloned(list, p) }

function actionsFor(p, list) {
  var acts = []
  function add(id, title, section, icon) {
    acts.push({ id: id, title: title, shortcut: "", section: section, icon: icon })
  }
  if (canToggle(p)) add("open", p.enabled ? "Disable Plugin" : "Enable Plugin", "primary", p.enabled ? "\uf204" : "\uf205")
  if (canRemove(p)) add("remove", "Remove Plugin", "primary", "\uf1f8")
  if (canClone(p, list)) add("clone", "Clone Plugin", "primary", "\uf24d")
  add("add", "Add Plugin…", "primary", "\uf067")
  add("copy-id", "Copy Plugin ID", "copy", "\uf0c5")
  if (/^https?:\/\//.test(p.url)) add("open-url", "Open Homepage", "copy", "\uf0c1")
  if (p.sourceDir) add("open-folder", "Open Folder", "copy", "\uf07b")
  // The first action is ↵; the rest show their key where they have one.
  var keys = { remove: "Ctrl X", "copy-id": "Ctrl Shift C", "open-url": "Ctrl O" }
  acts.forEach(function(a, i) { a.shortcut = i === 0 ? "↵" : keys[a.id] || "" })
  return acts
}

// What an action runs. `argv` runs directly; `terminal` is a shell command
// line for Omarchy's presentation terminal (removing and cloning ask
// questions there). Only a checked id goes in; "" when the action isn't
// offered for this plugin.
function command(action, p, list) {
  if (action === "add") return { terminal: "omarchy-plugin-add" }
  if (!p || !ID_PATTERN.test(p.id)) return null
  if (action === "open" && canToggle(p)) return { argv: [p.enabled ? "omarchy-plugin-disable" : "omarchy-plugin-enable", p.id] }
  if (action === "remove" && canRemove(p)) return { terminal: "omarchy-plugin-remove " + p.id }
  if (action === "clone" && canClone(p, list)) return { terminal: "omarchy-plugin-clone " + p.id + " --edit" }
  return null
}

if (typeof module !== "undefined") module.exports = {
  ID_PATTERN: ID_PATTERN, SELF_ID: SELF_ID, DEFAULT_FILTER: DEFAULT_FILTER,
  parseList: parseList, parseFilter: parseFilter, filterOptions: filterOptions,
  applyFilterOption: applyFilterOption, isActiveOption: isActiveOption, filterLabel: filterLabel,
  matches: matches, candidate: candidate, sections: sections, find: find,
  detail: detail, actionsFor: actionsFor, command: command
}
