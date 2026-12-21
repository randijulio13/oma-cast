import QtQuick
import Quickshell
import Quickshell.Io
import "../core/Plugins.js" as Plugins

// Plugins: Omarchy's shell plugins with their enabled state, from
// services/plugin-list.sh (~70 ms, its own process), reloaded on each push.
// Every command line here is constant apart from a plugin id taken from that
// list; no user text reaches a process.
//
// Enabling or disabling writes shell.json, and the shell reloads its whole
// configuration, omacast included: the command runs detached so it outlives
// that reload, and a failure comes back as a desktop notification.
Item {
  id: source

  property var plugins: []
  readonly property bool loading: listProc.running
  property bool refreshQueued: false
  signal loaded()

  readonly property string script: decodeURIComponent(String(Qt.resolvedUrl("plugin-list.sh")).replace(/^file:\/\//, ""))

  function refresh() {
    if (listProc.running) { source.refreshQueued = true; return }
    listProc.running = true
  }

  // Runs an action's command (Plugins.command): enable and disable detached,
  // the rest in Omarchy's terminal.
  function run(action, plugin) {
    var cmd = Plugins.command(action, plugin, source.plugins)
    if (!cmd) return false
    if (cmd.terminal) {
      Quickshell.execDetached(["omarchy-launch-floating-terminal-with-presentation", cmd.terminal])
      return true
    }
    Quickshell.execDetached(["bash", "-c",
      "err=$(\"$@\" 2>&1 >/dev/null) || notify-send -a omacast \"Plugin change failed\" \"${err##*$'\\n'}\"",
      "omacast-plugin"].concat(cmd.argv))
    return true
  }

  Process {
    id: listProc
    command: ["bash", source.script]
    stdout: StdioCollector {
      onStreamFinished: {
        source.plugins = Plugins.parseList(text)
        source.loaded()
      }
    }
    onExited: if (source.refreshQueued) { source.refreshQueued = false; Qt.callLater(source.refresh) }
  }
}
