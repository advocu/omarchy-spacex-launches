.pragma library

// Network gate, URL rules, and Launch Library 2 JSON parser for SpaceX Launches.
// Pure JavaScript with no QML types, so the same file runs in the shell and
// under a plain JavaScript engine in tests.

var MAX_BYTES = 262144          // 256 KiB
var TIMEOUT_MS = 10000          // 10 s per request
var CACHE_MS = 10 * 60 * 1000   // 10 min in-memory cache cooldown
var MAX_UPCOMING = 5
var MAX_SLUG_CHARS = 128
var SPACEX_LSP_ID = 121

var UPCOMING_URL = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?lsp__id=121&limit=10"
var ALLOWED_REDIRECT_BASE = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/"
var FALLBACK_OPEN_URL = "https://www.spacex.com/launches/"
var MORE_PREFIX = "https://spacelaunchnow.me/launch/"
var MORE_APP_PREFIX = "https://spacelaunchnow.app/launch/"

var WEEKDAYS_UTC = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
var MONTHS_LONG = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
]
var MONTHS_SHORT = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
]

// ---------------------------------------------------------------- cache & URLs

function isFresh(loadedAt, now) {
    return typeof loadedAt === "number" &&
        typeof now === "number" &&
        isFinite(loadedAt) &&
        isFinite(now) &&
        loadedAt <= now &&
        (now - loadedAt) < CACHE_MS
}

function isValidSlug(slug) {
    if (typeof slug !== "string") return false
    if (slug.length === 0 || slug.length > MAX_SLUG_CHARS) return false
    if (slug === "." || slug.indexOf("..") !== -1) return false
    return /^[a-z0-9][a-z0-9-]*$/i.test(slug)
}

function isAllowedRequestUrl(url) {
    return url === UPCOMING_URL
}

function isAllowedRedirectUrl(url) {
    if (url === undefined || url === null || url === "") return true
    if (typeof url !== "string") return false
    if (url.indexOf(ALLOWED_REDIRECT_BASE) !== 0) return false
    var rest = url.substring(ALLOWED_REDIRECT_BASE.length)
    if (rest === "") return true
    if (rest.charAt(0) !== "?") return false
    if (rest.indexOf("#") !== -1) return false
    return !/[\s\u0000-\u001f\u007f]/.test(rest)
}

function isAllowedOpenUrl(url) {
    if (typeof url !== "string") return false
    if (url === FALLBACK_OPEN_URL) return true
    if (url.indexOf(MORE_PREFIX) === 0) {
        return isValidSlug(url.substring(MORE_PREFIX.length))
    }
    if (url.indexOf(MORE_APP_PREFIX) === 0) {
        return isValidSlug(url.substring(MORE_APP_PREFIX.length))
    }
    return false
}

// Builds https://spacelaunchnow.me/launch/{slug} for a valid slug, or falls
// back to https://www.spacex.com/launches/. Ignores any extra arguments and
// never uses a server-supplied url field.
function moreUrl(slug) {
    if (isValidSlug(slug)) {
        var url = MORE_PREFIX + slug
        if (isAllowedOpenUrl(url)) return url
    }
    return FALLBACK_OPEN_URL
}

// ---------------------------------------------------------------- dates & text

function pad2(n) {
    return n < 10 ? "0" + n : String(n)
}

function isSpaceXLaunch(item) {
    return Boolean(
        item &&
        typeof item === "object" &&
        item.launch_service_provider &&
        typeof item.launch_service_provider === "object" &&
        item.launch_service_provider.id === SPACEX_LSP_ID
    )
}

function utcDateFromNet(net) {
    if (typeof net !== "string" || net.trim() === "") return ""
    var ms = Date.parse(net)
    if (!isFinite(ms)) return ""
    var d = new Date(ms)
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate())
}

function todayUtcDate(nowMs) {
    var ms = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now()
    var d = new Date(ms)
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate())
}

function formatUtcHeader(nowMs) {
    var ms = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now()
    var d = new Date(ms)
    return WEEKDAYS_UTC[d.getUTCDay()] + ", " +
        d.getUTCDate() + " " +
        MONTHS_LONG[d.getUTCMonth()] + " " +
        d.getUTCFullYear() + " UTC"
}

function formatNetUtc(net) {
    if (typeof net !== "string" || net.trim() === "") return ""
    var ms = Date.parse(net)
    if (!isFinite(ms)) return ""
    var d = new Date(ms)
    return d.getUTCDate() + " " +
        MONTHS_SHORT[d.getUTCMonth()] + " " +
        d.getUTCFullYear() + ", " +
        pad2(d.getUTCHours()) + ":" +
        pad2(d.getUTCMinutes()) + " UTC"
}

function cleanText(s, maxChars) {
    if (s === undefined || s === null) return ""
    var t = String(s)
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
        .replace(/\s+/g, " ")
        .trim()
    if (maxChars > 0 && t.length > maxChars) {
        t = t.substring(0, maxChars - 1).replace(/\s+\S*$/, "") + "\u2026"
    }
    return t
}

// ---------------------------------------------------------------- parser

function parseUpcoming(jsonText) {
    if (typeof jsonText !== "string" || jsonText.trim() === "") {
        return { error: "Empty response from Launch Library 2.", results: [] }
    }
    var data
    try {
        data = JSON.parse(jsonText)
    } catch (e) {
        return { error: "Invalid JSON from Launch Library 2.", results: [] }
    }
    if (!data || !Array.isArray(data.results)) {
        return { error: "Unexpected response format from Launch Library 2.", results: [] }
    }

    var out = []
    for (var i = 0; i < data.results.length; i++) {
        var raw = data.results[i]
        if (!isSpaceXLaunch(raw)) continue

        var name = cleanText(raw.name || "", 160)
        if (!name) continue

        var net = typeof raw.net === "string" ? raw.net.trim() : ""
        var netLabel = formatNetUtc(net)
        var rawSlug = typeof raw.slug === "string" ? raw.slug.trim() : ""
        var slug = isValidSlug(rawSlug) ? rawSlug : ""
        var status = raw.status && typeof raw.status === "object"
            ? cleanText(raw.status.abbrev || raw.status.name || "", 40)
            : ""
        var pad = raw.pad && typeof raw.pad === "object"
            ? cleanText(raw.pad.name || "", 80)
            : ""
        var vehicle = raw.rocket && raw.rocket.configuration && typeof raw.rocket.configuration === "object"
            ? cleanText(raw.rocket.configuration.name || "", 60)
            : ""

        out.push({
            name: name,
            net: net,
            netLabel: netLabel,
            slug: slug,
            status: status,
            pad: pad,
            vehicle: vehicle
        })
    }

    return { error: "", results: out }
}

function selectLaunches(spaceXItems, nowMs) {
    if (!Array.isArray(spaceXItems) || spaceXItems.length === 0) {
        return {
            mode: "empty",
            label: "No upcoming SpaceX launches found.",
            items: []
        }
    }

    var refMs = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now()
    var refDate = new Date(refMs)
    var today = todayUtcDate(refMs)
    var todayStartMs = Date.UTC(
        refDate.getUTCFullYear(),
        refDate.getUTCMonth(),
        refDate.getUTCDate(),
        0, 0, 0, 0
    )

    var valid = []
    for (var i = 0; i < spaceXItems.length; i++) {
        var item = spaceXItems[i]
        if (!item || typeof item !== "object") continue
        if (typeof item.name !== "string" || item.name.trim() === "") continue
        if (item.launch_service_provider !== undefined && !isSpaceXLaunch(item)) continue
        var netDate = utcDateFromNet(item.net)
        if (!netDate) continue
        var netMs = Date.parse(item.net)
        if (!isFinite(netMs)) continue
        valid.push({ item: item, netDate: netDate, netMs: netMs })
    }

    if (valid.length === 0) {
        return {
            mode: "empty",
            label: "No upcoming SpaceX launches found.",
            items: []
        }
    }

    valid.sort(function (a, b) {
        return a.netMs - b.netMs
    })

    var todayItems = []
    for (var j = 0; j < valid.length; j++) {
        if (valid[j].netDate === today) {
            todayItems.push(valid[j].item)
        }
    }

    if (todayItems.length > 0) {
        return {
            mode: "today",
            label: "SpaceX launches today (" + today + " UTC)",
            items: todayItems
        }
    }

    var futureOrToday = []
    var earlier = []
    for (var k = 0; k < valid.length; k++) {
        if (valid[k].netMs >= todayStartMs) futureOrToday.push(valid[k].item)
        else earlier.push(valid[k].item)
    }

    var upcoming = futureOrToday.concat(earlier).slice(0, MAX_UPCOMING)
    return {
        mode: "upcoming",
        label: "No SpaceX launches today (" + today + " UTC). Showing next upcoming flights:",
        items: upcoming
    }
}

// ---------------------------------------------------------------- bytes

function utf8Length(s) {
    var n = 0
    for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i)
        if (c < 0x80) n += 1
        else if (c < 0x800) n += 2
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
            var d = s.charCodeAt(i + 1)
            if (d >= 0xdc00 && d <= 0xdfff) { n += 4; i++ } else n += 3
        } else n += 3
    }
    return n
}

function overCap(s) {
    if (typeof s !== "string") return false
    if (s.length > MAX_BYTES) return true
    return utf8Length(s) > MAX_BYTES
}

// ---------------------------------------------------------------- request

// Start one bounded GET with the given XMLHttpRequest object.
// onDone(error, text) runs exactly once: error is "" on success or a short
// message on failure. Returns { abort(reason), checkBuffer(), timeout(), finished }
// or null if the URL is refused (open() is never called).
function startGet(xhr, url, onDone) {
    if (!isAllowedRequestUrl(url)) {
        onDone("Refused: not an allowed Launch Library 2 URL.", "")
        return null
    }

    var handle = { finished: false, url: url }

    function finish(error, text) {
        if (handle.finished) return
        handle.finished = true
        onDone(error, error ? "" : text)
    }

    function fail(error) {
        if (handle.finished) return
        handle.finished = true
        xhr.onreadystatechange = function () {}
        try { xhr.abort() } catch (e) {}
        onDone(error, "")
    }

    function redirectOk() {
        return isAllowedRedirectUrl(xhr.responseURL)
    }

    function statusOk() {
        return xhr.status === 200
    }

    xhr.onreadystatechange = function () {
        if (handle.finished) return
        var state = xhr.readyState
        if (state === 2) {                       // HEADERS_RECEIVED
            if (!redirectOk()) return fail("Refused: the site redirected off the allowed URL.")
            if (!statusOk()) return fail("Launch Library answered HTTP " + xhr.status + ".")
            var len = parseInt(xhr.getResponseHeader("Content-Length") || "", 10)
            if (isFinite(len) && len > MAX_BYTES) return fail("Refused: response larger than 256 KiB.")
            var type = String(xhr.getResponseHeader("Content-Type") || "").toLowerCase()
            if (type && type.indexOf("json") === -1) return fail("Unexpected response type from Launch Library 2.")
        } else if (state === 3) {                // LOADING
            if (!redirectOk()) return fail("Refused: the site redirected off the allowed URL.")
            handle.checkBuffer()
        } else if (state === 4) {                // DONE
            if (!redirectOk()) return fail("Refused: the site redirected off the allowed URL.")
            if (xhr.status === 0) return fail("Network error: could not reach ll.thespacedevs.com.")
            if (!statusOk()) return fail("Launch Library answered HTTP " + xhr.status + ".")
            var text = xhr.responseText
            if (overCap(text)) { text = ""; return fail("Refused: response larger than 256 KiB.") }
            finish("", typeof text === "string" ? text : "")
        }
    }

    handle.checkBuffer = function () {
        if (handle.finished) return
        var state = xhr.readyState
        if (state !== 3 && state !== 4) return
        if (overCap(xhr.responseText)) fail("Refused: response larger than 256 KiB.")
    }
    handle.timeout = function () {
        fail("Timed out after " + Math.round(TIMEOUT_MS / 1000) + " s.")
    }
    handle.abort = function (reason) {
        fail(reason || "Cancelled.")
    }

    xhr.open("GET", url)
    xhr.setRequestHeader("Accept", "application/json")
    xhr.send()
    return handle
}
