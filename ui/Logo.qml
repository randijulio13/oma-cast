import QtQuick
import qs.Commons
import qs.Commons as Commons

// Local tweak: the Omarchy logo glyph (U+E900 in the omarchy font), in the
// theme's text colour, in place of the omacast logo. The original drew ui/logo.svg as an Image.
Item {
  id: logo

  property real size: 0

  width: size
  height: size

  Text {
    anchors.centerIn: parent
    textFormat: Text.PlainText
    text: "\ue900"
    font.family: "omarchy"
    font.pixelSize: Math.round(logo.size * 0.8)
    color: Commons.Color.menu.text
  }
}
