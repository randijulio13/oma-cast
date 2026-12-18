import QtQuick
import qs.Commons
import qs.Commons as Commons

// Local tweak: a theme-coloured magnifier glyph (Nerd Font U+F002) in place of
// the omacast logo. The original drew ui/logo.svg as an Image.
Item {
  id: logo

  property real size: 0

  width: size
  height: size

  Text {
    anchors.centerIn: parent
    textFormat: Text.PlainText
    text: ""
    font.family: Style.font.menuFamily
    font.pixelSize: Math.round(logo.size * 0.8)
    color: Commons.Color.menu.text
  }
}
