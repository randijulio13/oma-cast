import QtQuick
import Quickshell
import Quickshell.Io
import "../core/Packages.js" as Packages

// Packages: the sync repos (`pacman -Ss`, ~170 ms for ~16k packages) plus the
// installed state (`pacman -Qqe`, `pacman -Qm`), reloaded each time the view
// opens so the ✓ marks are fresh; the AUR name list (`yay -Sl aur`, ~2.5 s
// for ~130k names) loads in the background and is kept for AUR_TTL_MS. Details
// (`pacman -Si` / `yay -Si`) are fetched for the selected row only and kept
// until the next reload. Every command line here is constant apart from a
// package name taken from those lists.
Item {
  id: source

  readonly property int aurTtlMs: 60 * 60 * 1000

  property var packages: []
  property var repoList: []
  property var info: ({})
  property bool aurAvailable: false
  readonly property bool loading: repoProc.running || explicitProc.running || foreignProc.running
  readonly property bool aurLoading: aurProc.running
  signal loaded()
  signal infoLoaded(string key)

  property var repoPkgs: []
  property var aurPkgs: []
  property real aurLoadedAt: 0
  property var explicit: ({})
  property var foreign: ({})
  property int pending: 0

  function refresh() {
    if (source.loading) return
    source.pending = 3
    repoProc.running = true
    explicitProc.running = true
    foreignProc.running = true
    if (!aurProc.running && Date.now() - source.aurLoadedAt > source.aurTtlMs) aurProc.running = true
  }

  function partDone() {
    source.pending = Math.max(0, source.pending - 1)
    if (source.pending === 0) source.rebuild()
  }

  function rebuild() {
    // Fresh copies: merge marks installed/explicit on the AUR objects.
    var aur = source.aurPkgs.map(function(p) { return Object.assign({}, p) })
    source.packages = Packages.merge(source.repoPkgs, aur, source.foreign, source.explicit)
    source.repoList = Packages.repos(source.packages)
    source.info = ({})
    source.loaded()
  }

  property var queue: []
  property string fetching: ""

  // A package from the lists, never typed text.
  function fetchInfo(pkg) {
    if (!pkg || pkg.repo === "local" || !Packages.NAME_PATTERN.test(pkg.name)) return
    var key = pkg.repo + "/" + pkg.name
    if (source.info[key] || source.fetching === key) return
    // Only the latest selection matters: drop anything still waiting.
    source.queue = [key]
    if (!details.running) source.next()
  }

  function next() {
    if (!source.queue.length) { source.fetching = ""; return }
    source.fetching = source.queue.shift()
    details.command = source.fetching.indexOf("aur/") === 0
      ? ["yay", "-Si", "--", source.fetching]
      : ["pacman", "-Si", "--", source.fetching]
    details.running = true
  }

  // Install, update or remove in Omarchy's presentation terminal.
  function run(action, pkg) {
    var cmd = Packages.command(action, pkg)
    if (!cmd) return false
    Quickshell.execDetached(["omarchy-launch-floating-terminal-with-presentation", cmd])
    return true
  }

  Process {
    id: repoProc
    command: ["pacman", "-Ss"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: { source.repoPkgs = Packages.parseSearch(text); source.partDone() }
    }
  }

  Process {
    id: explicitProc
    command: ["pacman", "-Qqe"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: {
        var names = {}
        text.split("\n").forEach(function(n) { if (n) names[n] = true })
        source.explicit = names
        source.partDone()
      }
    }
  }

  Process {
    id: foreignProc
    command: ["pacman", "-Qm"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: { source.foreign = Packages.parseInstalled(text); source.partDone() }
    }
  }

  // No yay, no AUR: the filter then only offers the sync repos.
  Process {
    id: aurProc
    command: ["bash", "-c", "command -v yay >/dev/null || exit 127; exec yay -Sl aur"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: {
        var list = Packages.parseAurList(text)
        source.aurAvailable = list.length > 0
        if (list.length) { source.aurPkgs = list; source.aurLoadedAt = Date.now() }
        if (!source.loading && source.pending === 0) source.rebuild()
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
