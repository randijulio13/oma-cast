import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import "ui"

Item {
  id: root

  property string omarchyPath: Quickshell.env("OMARCHY_PATH")
  property var shell: null
  property var manifest: null

  readonly property string pluginId: (root.manifest && root.manifest.id) || "typecraft.omacast"

  property bool opened: false
  property double openedAt: 0


  function open(payloadJson) {
    var payload = ({})
    try { payload = JSON.parse(payloadJson || "{}") } catch (e) { payload = ({}) }
    var wasOpen = root.opened
    root.opened = true
    root.openedAt = Date.now()
    launcher.prepare(payload)
    if (!wasOpen) {
      root.hideOtherOverlays()
      backend.emit("window.visibilityChanged", { visible: true })
    }
  }

  // One modal overlay at a time. omacast's surface stays mapped, so an
  // Omarchy overlay mapped after it (the wallpaper picker, the menu, …) stacks
  // above it on the same layer and keeps the keyboard. Close those first. The
  // scoped plugin shell refuses hide() for other plugins, so go through the
  // shell's IPC. Fixed ids only: no user text in argv. [D]
  readonly property var exclusiveOverlays: [
    "omarchy.image-picker", "omarchy.menu", "omarchy.emojis",
    "omarchy.clipboard", "omarchy.reminders"
  ]
  function hideOtherOverlays() {
    Quickshell.execDetached(["bash", "-c",
      'for id in "$@"; do omarchy-shell shell hide "$id" >/dev/null 2>&1; done',
      "omacast-hide-overlays"].concat(root.exclusiveOverlays))
  }

  function close() {
    if (!root.opened) return
    root.opened = false
    backend.emit("window.visibilityChanged", { visible: false })
  }


  function show() {
    if (root.opened) return
    if (root.shell && root.shell.summon(root.pluginId, "{}")) return
    root.open("{}")
  }

  function hide() {
    if (!root.opened) return
    if (root.shell && root.shell.hide(root.pluginId)) {
      root.close()
      return
    }
    root.close()
  }

  function toggle() {
    if (root.opened) root.hide()
    else root.show()
  }

  // A command's own hotkey toggles it: a second press while its view is on
  // screen closes the launcher, as the launcher hotkey does.
  function toggleView(commandId, kind) {
    if (root.opened && launcher.view.kind === kind) root.hide()
    else root.run(commandId)
  }

  // The view the last run() pushed, so a command's hotkey can close it again
  // (omacast:emoji, `omacast toggle <commandId>`). [D]
  property string lastRunId: ""
  property string lastRunKey: ""
  function viewKey(view) {
    return view ? String(view.kind || "") + "|" + String(view.menuId || "") + "|" + String(view.title || "") : ""
  }

  function toggleRun(commandId) {
    if (root.opened && root.lastRunId === commandId && launcher.stack.length === 2
        && root.viewKey(launcher.view) === root.lastRunKey) {
      root.hide()
      return { ok: true, data: { close: true } }
    }
    return root.run(commandId)
  }

  function run(commandId) {
    // `omacast run` is explicit, so it skips the confirmation alert.
    var r = backend.callSync("rootSearch.performAction", { id: commandId, action: "open", query: "", confirmed: true })
    if (!r.ok) return r
    var outcome = r.data || {}
    if (outcome.push) {
      root.show()
      launcher.popToRoot()
      launcher.push(outcome.push)
      root.lastRunId = commandId
      root.lastRunKey = root.viewKey(launcher.view)
    } else if (outcome.close) {
      root.hide()
      if (outcome.hud) launcher.hud(outcome.hud)
    }
    return r
  }

  Backend {
    id: backend
    appLibrary: root.shell ? root.shell.appLibrary : null
    summon: function(id, payload) { return root.shell ? root.shell.summon(id, payload) : false }
    launcherHasKeyboard: launcher.hasKeyboard
  }

  // A script command's last line of output: a toast if the launcher is still
  // open, else a HUD (SPEC §10.2 Toast → HUD).
  Connections {
    target: backend
    function onNotification(method, data) {
      if (method !== "scriptCommands.finished") return
      if (root.opened && data.mode !== "silent") launcher.showToast(data.style, data.title)
      else launcher.hud(data.title)
    }
  }

  LauncherWindow {
    id: launcher
    shown: root.opened
    backend: backend
    appLibrary: backend.appLibrary
    onDismissRequested: root.hide()
  }

  GlobalShortcut {
    appid: "omacast"
    name: "toggle"
    description: "Toggle omacast"
    onPressed: root.toggle()
  }

  // The root list showing only Applications: hl.dsp.global("omacast:apps").
  // A second press while it is on screen closes the launcher.
  function toggleApps() {
    if (root.opened && launcher.atRoot && launcher.rootFilter === "applications") {
      root.hide()
      return
    }
    launcher.popToRoot("applications")
    root.show()
  }

  GlobalShortcut {
    appid: "omacast"
    name: "apps"
    description: "Toggle omacast Applications"
    onPressed: root.toggleApps()
  }

  // Toggles Switch Theme directly: hl.dsp.global("omacast:theme").
  GlobalShortcut {
    appid: "omacast"
    name: "theme"
    description: "Toggle omacast Switch Theme"
    onPressed: root.toggleView("builtin:switch-theme", "theme")
  }

  // Toggles Packages directly: hl.dsp.global("omacast:packages").
  GlobalShortcut {
    appid: "omacast"
    name: "packages"
    description: "Toggle omacast Packages"
    onPressed: root.toggleView("builtin:packages", "package")
  }

  // Toggles Plugins directly: hl.dsp.global("omacast:plugins").
  GlobalShortcut {
    appid: "omacast"
    name: "plugins"
    description: "Toggle omacast Plugins"
    onPressed: root.toggleView("builtin:plugins", "plugin")
  }

  // Toggles Clipboard History directly: hl.dsp.global("omacast:clipboard").
  GlobalShortcut {
    appid: "omacast"
    name: "clipboard"
    description: "Toggle omacast Clipboard History"
    onPressed: root.toggleView("builtin:clipboard-history", "clipboard")
  }

  // Opens Emoji & Symbols directly: hl.dsp.global("omacast:emoji").
  GlobalShortcut {
    appid: "omacast"
    name: "emoji"
    description: "Toggle omacast Emoji & Symbols"
    onPressed: root.toggleRun("builtin:emoji-picker")
  }

  IpcHandler {
    target: "omacast"

    function toggle(): string {
      root.toggle()
      return root.opened ? "shown" : "hidden"
    }

    function show(): string {
      root.show()
      return "shown"
    }

    function hide(): string {
      root.hide()
      return "hidden"
    }

    function isOpen(): string {
      return root.opened ? "true" : "false"
    }

    function ping(): string {
      return "ok"
    }

    function run(commandId: string): string {
      return JSON.stringify(root.run(commandId))
    }

    function toggleRun(commandId: string): string {
      return JSON.stringify(root.toggleRun(commandId))
    }

    function call(method: string, dataJson: string): string {
      var data = null
      if (dataJson && dataJson.length > 0) {
        try { data = JSON.parse(dataJson) } catch (e) {
          return JSON.stringify({ ok: false, error: "data is not JSON: " + e })
        }
      }
      return JSON.stringify(backend.callSync(method, data))
    }
  }
}
