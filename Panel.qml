import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Launches.js" as LL

// SpaceX Launches panel. Network rules live in Launches.js; this file only
// decides when a request may start (panel open or Refresh) and keeps at most
// one request in flight.
Panel {
    id: root
    moduleName: "io.github.advocu.spacex-launches"
    manageIpc: false

    property var anchorItem: null
    property var hostWidget: null

    readonly property color textColor: root.barForeground
    readonly property color bodyText: Qt.rgba(root.textColor.r, root.textColor.g, root.textColor.b, 0.90)
    readonly property color secondaryText: Qt.rgba(root.textColor.r, root.textColor.g, root.textColor.b, 0.78)
    readonly property color accentColor: Commons.Color.accent
    readonly property color warnColor: Commons.Color.urgent
    readonly property string fontFamily: root.bar ? root.bar.fontFamily : Style.font.family

    // Feed state: "idle", "loading", "ready", "empty", "error".
    property string feedState: "idle"
    property string feedError: ""
    property string inlineError: ""
    property bool updating: false
    property double headerNow: Date.now()
    property var view: ({ mode: "empty", label: "", sublabel: "", items: [] })
    property int selectedIndex: -1

    // The one in-flight request (a Launches.js handle), or null.
    property var request: null
    readonly property string reasonClosed: "Panel closed."
    readonly property string reasonReplaced: "Replaced by a newer request."

    onOpenedChanged: {
        if (root.opened) {
            root.headerNow = Date.now()
            root.loadLaunches(false)
        } else {
            root.selectedIndex = -1
            root.cancelRequest(root.reasonClosed)
        }
    }

    function open() {
        root.controller.show()
    }

    function close() {
        root.selectedIndex = -1
        root.cancelRequest(root.reasonClosed)
        root.controller.hide()
    }

    function switchPanel(direction) {
        if (root.bar && typeof root.bar.switchPanelFrom === "function")
            return root.bar.switchPanelFrom(root.hostWidget || root, direction)
        return false
    }

    // ---- requests

    function cancelRequest(reason) {
        var r = root.request
        root.request = null
        watchdog.stop()
        timeoutTimer.stop()
        if (r && !r.finished) r.abort(reason)
    }

    function startRequest(url, onDone) {
        root.cancelRequest(root.reasonReplaced)
        var handle = null
        handle = LL.startGet(new XMLHttpRequest(), url, function(error, text) {
            if (root.request === handle) {
                root.request = null
                watchdog.stop()
                timeoutTimer.stop()
            }
            onDone(error, text)
        })
        if (handle && !handle.finished) {
            root.request = handle
            watchdog.start()
            timeoutTimer.restart()
        }
    }

    function cancelled(error) {
        return error === root.reasonClosed || error === root.reasonReplaced
    }

    function applySelection(items, nowMs, preserveIndex) {
        var nextView = LL.selectLaunches(items, nowMs)
        if (!LL.viewsEqual(root.view, nextView)) {
            root.view = nextView
        }
        if (typeof preserveIndex === "number" && preserveIndex >= 0 && preserveIndex < nextView.items.length) {
            root.selectedIndex = preserveIndex
        } else {
            root.selectedIndex = -1
        }
        root.feedState = nextView.items.length > 0 ? "ready" : "empty"
    }

    function startDetailedFetch() {
        var now = root.headerNow || Date.now()
        if (!LL.shouldFetchDetailed(now)) return
        LL.snapshotVisibleForDetailed(now)
        root.startRequest(LL.DETAILED_URL, function(error, text) {
            if (root.cancelled(error)) {
                LL.markDetailedCancelled()
                return
            }
            if (error) {
                LL.markDetailedFailed()
                return
            }
            var baseItems = LL.getCachedItems()
            var checked = LL.parseDetailedChecked(text)
            var updated = LL.applyDetailedResult(baseItems, error, text)
            text = ""
            if (updated === baseItems) {
                LL.markDetailedFailed()
                return
            }
            // Success only: rememberDetailed marks returned SpaceX ids (D2)
            // plus the visible keys captured at request start (D5).
            LL.rememberDetailed(updated, checked.results)
            var prevSelected = root.selectedIndex
            root.applySelection(LL.getCachedItems(), root.headerNow || Date.now(), prevSelected)
        })
    }

    function loadLaunches(force) {
        var now = Date.now()
        root.headerNow = now
        var plan = LL.planOpen(now, force === true)

        if (plan.keepExisting && LL.hasCache()) {
            root.applySelection(plan.items, now, root.selectedIndex)
        }

        if (plan.action === "force-blocked") {
            return
        }

        if (plan.showUpdating) {
            root.updating = true
        }

        if (!plan.fetchPrimary) {
            root.updating = false
            if (plan.fetchDetailed) {
                root.startDetailedFetch()
            }
            return
        }

        if (!plan.keepExisting) {
            if (root.feedState === "loading") return
            root.feedState = "loading"
            root.feedError = ""
            root.inlineError = ""
        }

        root.startRequest(LL.UPCOMING_URL, function(error, text) {
            if (error === root.reasonReplaced) return
            root.updating = false
            if (root.cancelled(error)) {
                if (LL.hasCache()) {
                    root.applySelection(LL.getCachedItems(), root.headerNow || Date.now(), root.selectedIndex)
                } else {
                    root.feedState = "idle"
                }
                return
            }
            if (error) {
                if (LL.hasCache()) {
                    root.inlineError = error
                } else {
                    root.feedState = "error"
                    root.feedError = error
                }
                return
            }
            var parsed = LL.parseUpcoming(text)
            text = ""
            if (parsed.error) {
                if (LL.hasCache()) {
                    root.inlineError = parsed.error
                } else {
                    root.feedState = "error"
                    root.feedError = parsed.error
                }
                return
            }
            var loadedAt = Date.now()
            root.headerNow = loadedAt
            root.inlineError = ""
            root.feedError = ""
            LL.rememberPrimary(parsed.results, loadedAt)
            root.applySelection(LL.getCachedItems(), loadedAt, root.selectedIndex)
            if (LL.shouldFetchDetailed(loadedAt)) {
                root.startDetailedFetch()
            }
        })
    }

    // ---- navigation & external links

    function selectRow(index) {
        if (root.feedState !== "ready" || !root.view.items || root.view.items.length === 0) {
            root.selectedIndex = -1
            refreshButton.forceActiveFocus()
            return
        }
        if (index < 0) {
            root.selectedIndex = -1
            refreshButton.forceActiveFocus()
            return
        }
        if (index >= root.view.items.length)
            index = root.view.items.length - 1
        root.selectedIndex = index
        launchesView.forceActiveFocus()
        launchesView.positionViewAtIndex(root.selectedIndex, ListView.Contain)
    }

    function openSelectedRow() {
        if (root.selectedIndex < 0 || !root.view.items || root.selectedIndex >= root.view.items.length)
            return
        var item = root.view.items[root.selectedIndex]
        root.openMore(item ? item.slug : "")
    }

    function handleListKey(event) {
        if (event.key === Qt.Key_Escape) {
            root.close()
            event.accepted = true
        } else if (event.key === Qt.Key_Down) {
            if (root.view.items && root.selectedIndex < root.view.items.length - 1)
                root.selectRow(root.selectedIndex + 1)
            event.accepted = true
        } else if (event.key === Qt.Key_Up) {
            if (root.selectedIndex <= 0)
                root.selectRow(-1)
            else
                root.selectRow(root.selectedIndex - 1)
            event.accepted = true
        } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
            root.openSelectedRow()
            event.accepted = true
        } else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
            root.switchPanel(event.key === Qt.Key_Backtab ? -1 : 1)
            event.accepted = true
        }
    }

    // Opens only https://spacelaunchnow.me/launch/{slug} or the SpaceX
    // launches fallback. Built from a validated slug, never from server URLs.
    function openMore(slug) {
        var url = LL.moreUrl(slug)
        if (LL.isAllowedOpenUrl(url)) Qt.openUrlExternally(url)
    }

    // Opens only an allowlisted https://(www.)spacex.com/launches/<path> URL
    // extracted from the detailed payload's info_urls.
    function openOfficial(url) {
        if (LL.isAllowedOfficialUrl(url)) Qt.openUrlExternally(url)
    }

    Timer {
        id: timeoutTimer
        interval: LL.TIMEOUT_MS
        repeat: false
        onTriggered: if (root.request) root.request.timeout()
    }

    // Size check on the buffered body while a request is in flight. Stops
    // when the request ends; never runs while the panel is closed.
    Timer {
        id: watchdog
        interval: 100
        repeat: true
        onTriggered: {
            if (root.request) root.request.checkBuffer()
            else stop()
        }
    }

    KeyboardPanel {
        id: panel
        anchorItem: root.anchorItem
        owner: root.hostWidget || root
        bar: root.bar
        open: root.opened
        focusTarget: refreshButton
        contentWidth: panel.fittedContentWidth(Style.space(520))
        contentHeight: panel.fittedContentHeight(mainColumn.implicitHeight)

        PanelKeyCatcher {
            id: keyCatcher
            anchors.fill: parent
            blocked: refreshButton.activeFocus || launchesView.activeFocus || root.selectedIndex >= 0
            onCloseRequested: root.close()
            onTabRequested: function(direction) {
                root.switchPanel(direction)
            }

            Column {
                id: mainColumn
                width: parent.width
                spacing: Style.space(10)

                // ---- Header row
                Row {
                    width: parent.width
                    spacing: Style.space(8)

                    Column {
                        width: parent.width - refreshButton.width - parent.spacing
                        spacing: Style.space(2)

                        Text {
                            width: parent.width
                            textFormat: Text.PlainText
                            text: "SpaceX Launches"
                            color: root.textColor
                            font.family: root.fontFamily
                            font.pixelSize: Style.font.heading
                            font.bold: true
                        }

                        Text {
                            width: parent.width
                            textFormat: Text.PlainText
                            text: LL.formatUtcHeader(root.headerNow)
                            color: root.accentColor
                            font.family: root.fontFamily
                            font.pixelSize: Style.font.caption
                            font.bold: true
                        }
                    }

                    Button {
                        id: refreshButton
                        text: root.updating ? "Updating\u2026" : (root.feedState === "loading" && !LL.hasCache() ? "Loading\u2026" : "Refresh")
                        bordered: true
                        foreground: root.textColor
                        fontFamily: root.fontFamily
                        anchors.verticalCenter: parent.verticalCenter
                        onClicked: root.loadLaunches(true)
                        Keys.onPressed: function(event) {
                            if (event.key === Qt.Key_Escape) {
                                root.close()
                                event.accepted = true
                            } else if (event.key === Qt.Key_Down) {
                                if (root.feedState === "ready" && root.view.items && root.view.items.length > 0) {
                                    root.selectRow(0)
                                    event.accepted = true
                                }
                            } else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
                                root.switchPanel(event.key === Qt.Key_Backtab ? -1 : 1)
                                event.accepted = true
                            }
                        }
                    }
                }

                // ---- Status / mode label
                Column {
                    width: parent.width
                    spacing: Style.space(2)

                    Text {
                        width: parent.width
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: root.feedState === "loading" ? "Loading SpaceX launches\u2026"
                            : root.feedState === "error" ? root.feedError
                            : root.feedState === "empty" ? (root.view.label || "No upcoming SpaceX launches found.")
                            : root.feedState === "ready" ? root.view.label
                            : "Open panel to load SpaceX launches."
                        color: root.feedState === "error" ? root.warnColor : root.secondaryText
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.bodySmall
                    }

                    Text {
                        width: parent.width
                        visible: root.feedState === "ready" && typeof root.view.sublabel === "string" && root.view.sublabel !== ""
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: root.view.sublabel || ""
                        color: root.secondaryText
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.bodySmall
                    }

                    Text {
                        width: parent.width
                        visible: root.inlineError !== "" && root.feedState !== "error"
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: root.inlineError
                        color: root.warnColor
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                    }
                }

                // ---- Launch list
                ListView {
                    id: launchesView
                    objectName: "launchesView"
                    width: parent.width
                    visible: root.feedState === "ready"
                    height: visible ? Math.min(contentHeight, Style.space(380)) : 0
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    interactive: contentHeight > height
                    spacing: Style.space(6)
                    model: root.view.items
                    keyNavigationEnabled: false
                    highlightFollowsCurrentItem: false

                    delegate: Rectangle {
                        id: launchCard
                        required property var modelData
                        required property int index
                        readonly property bool isSelected: root.selectedIndex === launchCard.index
                        width: launchesView.width
                        height: launchRow.implicitHeight + Style.space(16)
                        radius: Style.cornerRadius
                        color: isSelected ? Qt.rgba(root.accentColor.r, root.accentColor.g, root.accentColor.b, 0.22) : Style.normalFill
                        border.width: 2
                        border.color: isSelected ? root.accentColor : "transparent"

                        Row {
                            id: launchRow
                            x: Style.space(8)
                            y: Style.space(8)
                            width: parent.width - Style.space(16)
                            spacing: Style.space(8)

                            Column {
                                width: parent.width - actionColumn.width - parent.spacing
                                spacing: Style.space(2)

                                Text {
                                    width: parent.width
                                    textFormat: Text.PlainText
                                    text: (launchCard.index + 1) + ". " + launchCard.modelData.name
                                    elide: Text.ElideRight
                                    color: root.textColor
                                    font.family: root.fontFamily
                                    font.pixelSize: Style.font.subtitle
                                    font.bold: true
                                }

                                Text {
                                    width: parent.width
                                    visible: text !== ""
                                    textFormat: Text.PlainText
                                    text: launchCard.modelData.netLabel
                                    elide: Text.ElideRight
                                    color: root.bodyText
                                    font.family: root.fontFamily
                                    font.pixelSize: Style.font.bodySmall
                                }

                                Text {
                                    width: parent.width
                                    visible: text !== ""
                                    textFormat: Text.PlainText
                                    text: {
                                        var parts = []
                                        if (launchCard.modelData.status) parts.push(launchCard.modelData.status)
                                        if (launchCard.modelData.pad) parts.push(launchCard.modelData.pad)
                                        return parts.join(" \u2022 ")
                                    }
                                    elide: Text.ElideRight
                                    color: root.secondaryText
                                    font.family: root.fontFamily
                                    font.pixelSize: Style.font.caption
                                }
                            }

                            Column {
                                id: actionColumn
                                width: Math.max(moreButton.implicitWidth, officialButton.visible ? officialButton.implicitWidth : 0)
                                spacing: Style.space(4)
                                anchors.top: parent.top

                                Button {
                                    id: moreButton
                                    width: actionColumn.width
                                    text: "More"
                                    bordered: true
                                    foreground: root.textColor
                                    fontFamily: root.fontFamily
                                    fontSize: Style.font.caption
                                    horizontalPadding: Style.space(8)
                                    verticalPadding: Style.space(3)
                                    tooltipText: "Open launch details in browser"
                                    onClicked: root.openMore(launchCard.modelData.slug)
                                }

                                Button {
                                    id: officialButton
                                    width: actionColumn.width
                                    visible: typeof launchCard.modelData.officialUrl === "string" && launchCard.modelData.officialUrl !== ""
                                    text: "Official"
                                    bordered: true
                                    foreground: root.textColor
                                    fontFamily: root.fontFamily
                                    fontSize: Style.font.caption
                                    horizontalPadding: Style.space(8)
                                    verticalPadding: Style.space(3)
                                    tooltipText: "Open official SpaceX mission page"
                                    onClicked: root.openOfficial(launchCard.modelData.officialUrl)
                                }
                            }
                        }

                        Keys.onPressed: function(event) { root.handleListKey(event) }
                    }

                    Keys.onPressed: function(event) { root.handleListKey(event) }
                }

                // ---- Attribution
                Column {
                    width: parent.width
                    spacing: Style.space(2)

                    Text {
                        width: parent.width
                        textFormat: Text.PlainText
                        text: LL.ATTRIBUTION_LINE
                        color: root.textColor
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.bodySmall
                        font.bold: true
                    }

                    Text {
                        width: parent.width
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        text: LL.UNOFFICIAL_LINE
                        color: root.secondaryText
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                    }
                }
            }
        }
    }
}
