import QtQuick
import qs.Ui

BarWidget {
    id: root
    moduleName: "io.github.advocu.spacex-launches"

    readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false
    readonly property bool popoutSwitchClosing: panelLoader.item ? panelLoader.item.popoutSwitchClosing === true : false

    function open() {
        if (panelLoader.item) panelLoader.item.open()
    }

    function close() {
        if (panelLoader.item) panelLoader.item.close()
    }

    function toggle() {
        if (panelLoader.item) panelLoader.item.toggle()
    }

    function closeForPopoutSwitch() {
        if (panelLoader.item) panelLoader.item.closeForPopoutSwitch()
    }

    function injectPanel() {
        if (!panelLoader.item) return
        panelLoader.item.bar = root.bar
        panelLoader.item.anchorItem = button
        panelLoader.item.hostWidget = root
    }

    implicitWidth: button.implicitWidth
    implicitHeight: button.implicitHeight
    onBarChanged: injectPanel()

    Loader {
        id: panelLoader
        active: true
        source: Qt.resolvedUrl("Panel.qml")
        visible: false
        onLoaded: {
            root.injectPanel()
            Qt.callLater(root.injectPanel)
        }
    }

    WidgetButton {
        id: button
        anchors.fill: parent
        bar: root.bar
        text: ""
        labelVisible: false
        hasVisualContent: true
        fixedWidth: Math.max(20, Math.round(button.barSize * 0.84))
        tooltipText: "SpaceX Launches"
        onPressed: function(buttonCode) {
            if (buttonCode === Qt.LeftButton) root.toggle()
        }

        Canvas {
            id: iconCanvas
            anchors.centerIn: parent
            width: Math.max(15, Math.round(button.barSize * 0.58))
            height: Math.max(14, Math.round(button.barSize * 0.54))
            scale: button.pressScale
            antialiasing: true

            readonly property color strokeColor: button.active && button.useActiveColor
                ? button.activeColor : button.foreground

            onStrokeColorChanged: requestPaint()
            onWidthChanged: requestPaint()
            onHeightChanged: requestPaint()

            onPaint: {
                var ctx = getContext("2d")
                ctx.reset()
                ctx.scale(width / 24, height / 24)
                ctx.strokeStyle = strokeColor
                ctx.fillStyle = strokeColor
                ctx.lineCap = "round"
                ctx.lineJoin = "round"

                // Minimalist filled rocket silhouette in 24x24 coordinates
                ctx.beginPath()
                ctx.moveTo(12.0, 2.0)
                ctx.quadraticCurveTo(15.6, 6.4, 15.6, 12.6)
                ctx.lineTo(15.6, 17.0)
                ctx.lineTo(13.8, 18.2)
                ctx.lineTo(14.3, 20.4)
                ctx.lineTo(9.7, 20.4)
                ctx.lineTo(10.2, 18.2)
                ctx.lineTo(8.4, 17.0)
                ctx.lineTo(8.4, 12.6)
                ctx.quadraticCurveTo(8.4, 6.4, 12.0, 2.0)
                ctx.closePath()
                ctx.fill()

                // Left fin
                ctx.beginPath()
                ctx.moveTo(8.5, 13.0)
                ctx.lineTo(4.6, 18.4)
                ctx.lineTo(8.5, 17.0)
                ctx.closePath()
                ctx.fill()

                // Right fin
                ctx.beginPath()
                ctx.moveTo(15.5, 13.0)
                ctx.lineTo(19.4, 18.4)
                ctx.lineTo(15.5, 17.0)
                ctx.closePath()
                ctx.fill()

                // Small porthole window cutout
                ctx.save()
                ctx.globalCompositeOperation = "destination-out"
                ctx.beginPath()
                ctx.arc(12.0, 9.8, 1.5, 0, Math.PI * 2)
                ctx.fill()
                ctx.restore()
            }
        }
    }
}
