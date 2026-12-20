import QtQuick
import Quickshell
import Quickshell.Io
import "../core/Packages.js" as Packages

// Install Package: every package in the sync databases (`pacman -Ss`, ~170 ms
// for ~16k packages), reloaded each time the view opens so the installed
// marks are fresh, plus `pacman -Si` details fetched one at a time for the
// selected row and kept until the next reload.
Item {
  id: source

  property var packages: []
  property var info: ({})
  readonly property bool loading: list.running
  signal loaded()
  signal infoLoaded(string key)

  function refresh() { if (!list.running) list.running = true }

  property var queue: []
  property string fetching: ""

  // A package from the list, never typed text.
  function fetchInfo(pkg) {
    if (!pkg || !Packages.NAME_PATTERN.test(pkg.name)) return
    var key = pkg.repo + "/" + pkg.name
    if (source.info[key] || source.fetching === key) return
    // Only the latest selection matters: drop anything still waiting.
    source.queue = [key]
    if (!details.running) source.next()
  }

  function next() {
    if (!source.queue.length) { source.fetching = ""; return }
    source.fetching = source.queue.shift()
    details.command = ["pacman", "-Si", "--", source.fetching]
    details.running = true
  }

  // Install, update or remove in Omarchy's presentation terminal (sudo).
  function run(action, pkg) {
    var cmd = Packages.command(action, pkg)
    if (!cmd) return false
    Quickshell.execDetached(["omarchy-launch-floating-terminal-with-presentation", cmd])
    return true
  }

  Process {
    id: list
    command: ["pacman", "-Ss"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: {
        source.packages = Packages.parseSearch(text)
        source.info = ({})
        source.loaded()
      }
    }
  }

  Process {
    id: details
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: {
        var key = source.fetching
        if (key) {
          var next = Object.assign({}, source.info)
          next[key] = Packages.parseInfo(text)
          source.info = next
          source.infoLoaded(key)
        }
        Qt.callLater(source.next)
      }
    }
  }
}
