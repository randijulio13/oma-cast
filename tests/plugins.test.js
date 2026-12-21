const test = require("node:test")
const assert = require("node:assert")
const Plugins = require("../core/Plugins.js")

const LIST = JSON.stringify([
  { id: "omarchy.clock", name: "Clock", description: "Shows the time", kinds: ["bar-widget"], firstParty: true, enabled: true, active: true, canDisable: true, sourceDir: "/usr/share/omarchy/shell/plugins/clock" },
  { id: "omarchy.bar", name: "Bar", description: "The bar", kinds: ["bar"], firstParty: true, enabled: true, canDisable: false },
  { id: "omarchy.camera", name: "Camera", description: "Camera in use", kinds: ["bar-widget"], firstParty: true, enabled: false },
  { id: "acme.weather", name: "Weather", description: "Forecast for the clock area", kinds: ["bar-widget", "service"], firstParty: false, enabled: false, url: "https://github.com/acme/weather", sourceDir: "/home/u/.config/omarchy/plugins/acme.weather" },
  { id: "me.clock", name: "My Clock", kinds: ["bar-widget"], firstParty: false, enabled: true, clonedFrom: "omarchy.clock" },
  { id: "typecraft.omacast", name: "omacast", kinds: ["menu"], firstParty: false, enabled: true },
  { id: "bad id; rm -rf", name: "Evil" }
])

test("parseList keeps valid ids, sorted by name, and survives bad output", () => {
  const list = Plugins.parseList(LIST)
  assert.deepStrictEqual(list.map(p => p.id), ["omarchy.bar", "omarchy.camera", "omarchy.clock", "me.clock", "typecraft.omacast", "acme.weather"])
  assert.deepStrictEqual(Plugins.parseList("not json"), [])
  assert.deepStrictEqual(Plugins.parseList("{}"), [])
})

test("filters combine status and source", () => {
  const list = Plugins.parseList(LIST)
  const ids = f => Plugins.matches(list, "", f).map(p => p.id)
  assert.deepStrictEqual(ids("disabled|all"), ["omarchy.camera", "acme.weather"])
  assert.deepStrictEqual(ids("enabled|user"), ["me.clock", "typecraft.omacast"])
  assert.strictEqual(Plugins.applyFilterOption("enabled|all", "source:user"), "enabled|user")
  assert.strictEqual(Plugins.applyFilterOption("enabled|user", "status:all"), "all|user")
  assert.strictEqual(Plugins.applyFilterOption("all|all", "status:nonsense"), "all|all")
  assert.ok(Plugins.isActiveOption("enabled|user", "source:user"))
  assert.strictEqual(Plugins.filterLabel("disabled|omarchy"), "Disabled · Omarchy")
  assert.strictEqual(Plugins.filterLabel("all|all"), "All Plugins")
})

test("search ranks names above descriptions", () => {
  const list = Plugins.parseList(LIST)
  assert.deepStrictEqual(Plugins.matches(list, "clock", "all|all").map(p => p.id), ["omarchy.clock", "me.clock", "acme.weather"])
  assert.deepStrictEqual(Plugins.matches(list, "zzz", "all|all"), [])
  const s = Plugins.sections(list, "", "all|all")[0]
  assert.strictEqual(s.title, "All Plugins (6)")
  assert.strictEqual(s.rows[0].candidate.id, "plugin:omarchy.bar")
})

test("actions follow what each plugin allows", () => {
  const list = Plugins.parseList(LIST)
  const acts = id => Plugins.actionsFor(Plugins.find(list, "plugin:" + id), list).map(a => a.id)
  assert.deepStrictEqual(acts("acme.weather"), ["open", "remove", "add", "copy-id", "open-url", "open-folder"])
  assert.strictEqual(Plugins.actionsFor(Plugins.find(list, "plugin:acme.weather"), list)[0].title, "Enable Plugin")
  // Omarchy's own: no remove; clone only while not cloned yet.
  assert.deepStrictEqual(acts("omarchy.camera"), ["open", "clone", "add", "copy-id"])
  assert.deepStrictEqual(acts("omarchy.clock"), ["open", "add", "copy-id", "open-folder"])
  // The bar can't be disabled; omacast can't switch itself off.
  assert.deepStrictEqual(acts("omarchy.bar"), ["clone", "add", "copy-id"])
  assert.deepStrictEqual(acts("typecraft.omacast"), ["add", "copy-id"])
})

test("commands carry only a checked id", () => {
  const list = Plugins.parseList(LIST)
  const p = id => Plugins.find(list, id)
  assert.deepStrictEqual(Plugins.command("open", p("acme.weather"), list), { argv: ["omarchy-plugin-enable", "acme.weather"] })
  assert.deepStrictEqual(Plugins.command("open", p("me.clock"), list), { argv: ["omarchy-plugin-disable", "me.clock"] })
  assert.deepStrictEqual(Plugins.command("remove", p("acme.weather"), list), { terminal: "omarchy-plugin-remove acme.weather" })
  assert.deepStrictEqual(Plugins.command("clone", p("omarchy.camera"), list), { terminal: "omarchy-plugin-clone omarchy.camera --edit" })
  assert.deepStrictEqual(Plugins.command("add", null, list), { terminal: "omarchy-plugin-add" })
  assert.strictEqual(Plugins.command("remove", p("omarchy.clock"), list), null)
  assert.strictEqual(Plugins.command("open", p("typecraft.omacast"), list), null)
  assert.strictEqual(Plugins.command("open", p("omarchy.bar"), list), null)
  assert.strictEqual(Plugins.command("open", { id: "x; rm -rf ~", enabled: false, canDisable: true }, list), null)
})

test("detail names the plugin in full", () => {
  const list = Plugins.parseList(LIST)
  const d = Plugins.detail(Plugins.find(list, "me.clock"), list)
  assert.strictEqual(d.title, "My Clock")
  assert.ok(d.info.some(r => r.label === "Source" && r.value === "Clone of omarchy.clock"))
  assert.ok(Plugins.detail(Plugins.find(list, "omarchy.clock"), list).info.some(r => r.label === "Cloned"))
})
