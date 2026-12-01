.pragma library

// Network gate, URL rules, and Launch Library 2 JSON parser for SpaceX Launches.
// Pure JavaScript with no QML types, so the same file runs in the shell and
// under a plain JavaScript engine in tests.

var MAX_BYTES = 262144          // 256 KiB
var MAX_DETAILED_BYTES = 524288 // 512 KiB
var TIMEOUT_MS = 10000          // 10 s per request
var CACHE_MS = 30 * 60 * 1000   // 30 min in-memory cache TTL
var FORCE_GUARD_MS = 15 * 1000    // 15 s anti-double-click guard for manual Refresh
var MAX_UPCOMING = 5
var MAX_SLUG_CHARS = 128
var SPACEX_LSP_ID = 121
var ATTRIBUTION_LINE = "Data from Launch Library 2 / The Space Devs \u00b7 Official links: SpaceX"
var UNOFFICIAL_LINE = "This is a strictly unofficial plugin and is not affiliated with, endorsed by, or supported by SpaceX."

var UPCOMING_URL = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?lsp__id=121&limit=10"
var DETAILED_URL = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?lsp__id=121&mode=detailed&limit=5"
var ALLOWED_REDIRECT_BASE = "https://ll.thespacedevs.com/2.3.0/launches/upcoming/"
var FALLBACK_OPEN_URL = "https://www.spacex.com/launches/"
var OFFICIAL_PREFIXES = [
    "https://www.spacex.com/launches/",
    "https://spacex.com/launches/",
]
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

// ---------------------------------------------------------------- process-wide cache

var cacheState = {
    hasCache: false,
    items: [],
    loadedAt: 0,
    lastForceAt: null,
    enrichedKeys: {},
    detailedComplete: false,
    detailedFailed: false,
    pendingDetailedVisible: null
}

function cloneItem(item) {
    if (!item || typeof item !== "object") return item
    var copy = {}
    for (var k in item) {
        if (Object.prototype.hasOwnProperty.call(item, k) && k !== "url") {
            copy[k] = item[k]
        }
    }
    if (typeof copy.officialUrl !== "string") copy.officialUrl = ""
    return copy
}

function cloneItems(items) {
    if (!Array.isArray(items)) return []
    var out = []
    for (var i = 0; i < items.length; i++) {
        out.push(cloneItem(items[i]))
    }
    return out
}

function itemCacheKey(item) {
    if (!item || typeof item !== "object") return ""
    var id = cleanId(item.id)
    if (id) return "id:" + id
    var slug = typeof item.slug === "string" ? item.slug.trim() : ""
    if (isValidSlug(slug)) return "slug:" + slug
    return ""
}

function markItemsEnriched(items) {
    if (!Array.isArray(items)) return
    for (var i = 0; i < items.length; i++) {
        // Record every passed item with a cache key as checked, including
        // rows with an empty officialUrl ("checked, none found"), so a
        // Refresh does not re-run mode=detailed for that id. Callers must
        // pass only the SpaceX rows the detailed (limit=5) response
        // actually returned, not the whole primary cache (D2).
        var key = itemCacheKey(items[i])
        if (key) cacheState.enrichedKeys[key] = true
    }
}

function allItemsEnriched(items) {
    if (!Array.isArray(items) || items.length === 0) return false
    for (var i = 0; i < items.length; i++) {
        var key = itemCacheKey(items[i])
        if (!key || cacheState.enrichedKeys[key] !== true) return false
    }
    return true
}

function resetCache() {
    cacheState.hasCache = false
    cacheState.items = []
    cacheState.loadedAt = 0
    cacheState.lastForceAt = null
    cacheState.enrichedKeys = {}
    cacheState.detailedComplete = false
    cacheState.detailedFailed = false
    cacheState.pendingDetailedVisible = null
}

function hasCache() {
    return cacheState.hasCache
}

function getCachedItems() {
    return cloneItems(cacheState.items)
}

function getCacheLoadedAt() {
    return cacheState.loadedAt
}

function isCacheFresh(now) {
    var refNow = now === undefined ? Date.now() : now
    return cacheState.hasCache && isFresh(cacheState.loadedAt, refNow)
}

function isForceBlocked(now) {
    if (typeof cacheState.lastForceAt !== "number" || !isFinite(cacheState.lastForceAt)) return false
    var refNow = now === undefined ? Date.now() : now
    return typeof refNow === "number" &&
        isFinite(refNow) &&
        cacheState.lastForceAt <= refNow &&
        (refNow - cacheState.lastForceAt) < FORCE_GUARD_MS
}

function recordForce(now) {
    cacheState.lastForceAt = typeof now === "number" && isFinite(now) ? now : Date.now()
}

function carryOfficialUrls(previousItems, nextItems) {
    if (!Array.isArray(nextItems)) return []
    var byId = {}
    var bySlug = {}
    if (Array.isArray(previousItems)) {
        for (var i = 0; i < previousItems.length; i++) {
            var prev = previousItems[i]
            if (!prev || typeof prev !== "object") continue
            var prevUrl = typeof prev.officialUrl === "string" ? prev.officialUrl.trim() : ""
            if (!isAllowedOfficialUrl(prevUrl)) continue
            var pid = cleanId(prev.id)
            var pslug = typeof prev.slug === "string" ? prev.slug.trim() : ""
            if (pid && !byId[pid]) byId[pid] = prevUrl
            if (pslug && isValidSlug(pslug) && !bySlug[pslug]) bySlug[pslug] = prevUrl
        }
    }

    var out = []
    for (var j = 0; j < nextItems.length; j++) {
        var item = nextItems[j]
        if (!item || typeof item !== "object") continue
        var nextUrl = typeof item.officialUrl === "string" ? item.officialUrl.trim() : ""
        if (!isAllowedOfficialUrl(nextUrl)) {
            nextUrl = ""
            var itemId = cleanId(item.id)
            var itemSlug = typeof item.slug === "string" ? item.slug.trim() : ""
            if (itemId && byId[itemId]) {
                nextUrl = byId[itemId]
            } else if (itemSlug && isValidSlug(itemSlug) && bySlug[itemSlug]) {
                nextUrl = bySlug[itemSlug]
            }
        }
        out.push(cloneItemWithOfficial(item, nextUrl))
    }
    return out
}

function rememberPrimary(items, now) {
    var carried = carryOfficialUrls(cacheState.items, Array.isArray(items) ? items : [])
    cacheState.items = carried
    cacheState.hasCache = true
    cacheState.loadedAt = typeof now === "number" && isFinite(now) ? now : Date.now()
    cacheState.detailedFailed = false
    cacheState.detailedComplete = carried.length > 0 && allItemsEnriched(carried)
}

function snapshotVisibleForDetailed(now) {
    // Capture the visible keys at detailed-request start (D5). Only a
    // later successful rememberDetailed consumes this snapshot.
    cacheState.pendingDetailedVisible = cloneItems(visibleItems(now))
}

function rememberDetailed(items, checkedRows) {
    var next = cloneItems(Array.isArray(items) ? items : [])
    cacheState.items = next
    // D2: mark the SpaceX rows the detailed (limit=5) response actually
    // returned, never every cached primary row.
    markItemsEnriched(Array.isArray(checkedRows) ? checkedRows : [])
    // D5: also mark the rows that were visible when that request started,
    // so a visible row the payload omitted is not retried forever.
    markItemsEnriched(Array.isArray(cacheState.pendingDetailedVisible) ? cacheState.pendingDetailedVisible : [])
    cacheState.pendingDetailedVisible = null
    cacheState.detailedFailed = false
    cacheState.detailedComplete = !shouldFetchDetailed(cacheState.loadedAt)
}

function markDetailedCancelled() {
    cacheState.pendingDetailedVisible = null
    cacheState.detailedComplete = false
}

function markDetailedFailed() {
    cacheState.pendingDetailedVisible = null
    cacheState.detailedComplete = false
    cacheState.detailedFailed = true
}

function visibleItems(now) {
    var view = selectLaunches(cacheState.items, now)
    return view && Array.isArray(view.items) ? view.items : []
}

function isRowChecked(item) {
    var key = itemCacheKey(item)
    return !!(key && cacheState.enrichedKeys[key] === true)
}

function shouldFetchDetailed(now) {
    if (!cacheState.hasCache) return false
    if (cacheState.items.length === 0) return false
    if (cacheState.detailedFailed) return false
    var visible = visibleItems(now)
    if (visible.length === 0) return false
    // Skip the detailed GET when every currently visible row has already
    // been checked (including "checked, none found"). A row that later
    // moves into the visible five is unchecked and triggers a re-check.
    if (allItemsEnriched(visible)) {
        cacheState.detailedComplete = true
        return false
    }
    cacheState.detailedComplete = false
    return true
}

// Decides what Panel.loadLaunches should do on open or manual Refresh.
// Records the force timestamp when action === "force" so the 15 s guard
// applies to subsequent manual Refresh clicks.
function planOpen(now, force) {
    var refNow = typeof now === "number" && isFinite(now) ? now : Date.now()
    var isForce = force === true
    var cached = cacheState.hasCache
    var cachedCopy = cached ? getCachedItems() : []

    if (isForce && isForceBlocked(refNow)) {
        return {
            action: "force-blocked",
            items: cachedCopy,
            fetchPrimary: false,
            fetchDetailed: false,
            showUpdating: false,
            keepExisting: true
        }
    }
    if (isForce) {
        recordForce(refNow)
        return {
            action: "force",
            items: cachedCopy,
            fetchPrimary: true,
            fetchDetailed: false,
            showUpdating: cached,
            keepExisting: cached
        }
    }
    if (isCacheFresh(refNow)) {
        return {
            action: "fresh",
            items: cachedCopy,
            fetchPrimary: false,
            fetchDetailed: shouldFetchDetailed(refNow),
            showUpdating: false,
            keepExisting: true
        }
    }
    if (cached) {
        return {
            action: "swr",
            items: cachedCopy,
            fetchPrimary: true,
            fetchDetailed: false,
            showUpdating: true,
            keepExisting: true
        }
    }
    return {
        action: "cold",
        items: [],
        fetchPrimary: true,
        fetchDetailed: false,
        showUpdating: false,
        keepExisting: false
    }
}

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
    return url === UPCOMING_URL || url === DETAILED_URL
}

function maxBytesForUrl(url) {
    if (url === UPCOMING_URL) return MAX_BYTES
    if (url === DETAILED_URL) return MAX_DETAILED_BYTES
    return 0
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

function isAllowedOfficialUrl(url) {
    if (typeof url !== "string") return false
    var path = ""
    for (var i = 0; i < OFFICIAL_PREFIXES.length; i++) {
        if (url.indexOf(OFFICIAL_PREFIXES[i]) === 0) {
            path = url.substring(OFFICIAL_PREFIXES[i].length)
            break
        }
    }
    if (!path || path.length > 256) return false
    if (path.indexOf("..") !== -1 || path.indexOf("//") !== -1) return false
    if (path.charAt(path.length - 1) === "/") {
        path = path.substring(0, path.length - 1)
    }
    if (!path) return false
    if (!/^[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/.test(path)) return false
    var parts = path.split("/")
    for (var j = 0; j < parts.length; j++) {
        if (parts[j] === "." || parts[j] === "..") return false
    }
    return true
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

function cleanId(rawId) {
    if (typeof rawId !== "string") return ""
    var id = rawId.trim()
    if (id.length === 0 || id.length > 128) return ""
    if (/[\u0000-\u001f\u007f]/.test(id)) return ""
    return id
}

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

        var id = cleanId(raw.id)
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
            id: id,
            name: name,
            net: net,
            netLabel: netLabel,
            slug: slug,
            status: status,
            pad: pad,
            vehicle: vehicle,
            officialUrl: ""
        })
    }

    return { error: "", results: out }
}

function officialUrlFromList(list) {
    if (!Array.isArray(list)) return ""
    for (var i = 0; i < list.length; i++) {
        var entry = list[i]
        var candidate = ""
        if (typeof entry === "string") {
            candidate = entry.trim()
        } else if (entry && typeof entry === "object" && typeof entry.url === "string") {
            candidate = entry.url.trim()
        }
        if (candidate && isAllowedOfficialUrl(candidate)) return candidate
    }
    return ""
}

function officialUrlFromDetailedItem(raw) {
    if (!isSpaceXLaunch(raw)) return ""
    var url = officialUrlFromList(raw.info_urls)
    if (url) return url
    return officialUrlFromList(raw.infoURLs)
}

function parseDetailedOfficials(jsonText) {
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
        var officialUrl = officialUrlFromDetailedItem(raw)
        if (!officialUrl) continue
        var id = cleanId(raw.id)
        var rawSlug = typeof raw.slug === "string" ? raw.slug.trim() : ""
        var slug = isValidSlug(rawSlug) ? rawSlug : ""
        if (!id && !slug) continue
        out.push({
            id: id,
            slug: slug,
            officialUrl: officialUrl
        })
    }

    return { error: "", results: out }
}

// All SpaceX rows in a successful detailed payload, including those with
// no official URL. Used to mark "checked, none found" for only the ids
// the limit=5 response actually returned (D2).
function parseDetailedChecked(jsonText) {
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
        var officialUrl = officialUrlFromDetailedItem(raw)
        var id = cleanId(raw.id)
        var rawSlug = typeof raw.slug === "string" ? raw.slug.trim() : ""
        var slug = isValidSlug(rawSlug) ? rawSlug : ""
        if (!id && !slug) continue
        out.push({
            id: id,
            slug: slug,
            officialUrl: officialUrl
        })
    }

    return { error: "", results: out }
}

function cloneItemWithOfficial(item, officialUrl) {
    var copy = {}
    for (var k in item) {
        if (Object.prototype.hasOwnProperty.call(item, k) && k !== "url") {
            copy[k] = item[k]
        }
    }
    copy.officialUrl = officialUrl
    return copy
}

function mergeOfficialUrls(primaryItems, officialItems) {
    if (!Array.isArray(primaryItems)) return []
    var byId = {}
    var bySlug = {}
    if (Array.isArray(officialItems)) {
        for (var i = 0; i < officialItems.length; i++) {
            var row = officialItems[i]
            if (!row || typeof row !== "object") continue
            if (!isAllowedOfficialUrl(row.officialUrl)) continue
            var rowId = cleanId(row.id)
            var rowSlug = typeof row.slug === "string" ? row.slug.trim() : ""
            if (rowId && !byId[rowId]) byId[rowId] = row.officialUrl
            if (rowSlug && isValidSlug(rowSlug) && !bySlug[rowSlug]) bySlug[rowSlug] = row.officialUrl
        }
    }

    var out = []
    for (var j = 0; j < primaryItems.length; j++) {
        var item = primaryItems[j]
        if (!item || typeof item !== "object") continue
        var itemId = cleanId(item.id)
        var itemSlug = typeof item.slug === "string" ? item.slug.trim() : ""
        var matched = ""
        if (itemId && byId[itemId]) {
            matched = byId[itemId]
        } else if (itemSlug && bySlug[itemSlug]) {
            matched = bySlug[itemSlug]
        }
        out.push(cloneItemWithOfficial(item, matched))
    }
    return out
}

function applyDetailedResult(primaryItems, error, text) {
    if (typeof error === "string" && error !== "") return primaryItems
    var parsed = parseDetailedOfficials(text)
    if (parsed.error) return primaryItems
    return mergeOfficialUrls(primaryItems, parsed.results)
}

function upcomingFallbackLines(todayDateString) {
    return {
        line1: "No SpaceX launches today (" + todayDateString + " UTC).",
        line2: "Showing next upcoming flights:"
    }
}

function selectLaunches(spaceXItems, nowMs) {
    if (!Array.isArray(spaceXItems) || spaceXItems.length === 0) {
        return {
            mode: "empty",
            label: "No upcoming SpaceX launches found.",
            sublabel: "",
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
            sublabel: "",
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
            sublabel: "",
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
    var lines = upcomingFallbackLines(today)
    return {
        mode: "upcoming",
        label: lines.line1,
        sublabel: lines.line2,
        items: upcoming
    }
}

function viewsEqual(a, b) {
    if (!a || typeof a !== "object" || Array.isArray(a)) return false
    if (!b || typeof b !== "object" || Array.isArray(b)) return false
    if (a.mode !== b.mode || a.label !== b.label || a.sublabel !== b.sublabel) return false

    var itemsA = Array.isArray(a.items) ? a.items : []
    var itemsB = Array.isArray(b.items) ? b.items : []
    if (itemsA.length !== itemsB.length) return false

    var fields = ["id", "name", "netLabel", "status", "pad", "slug", "officialUrl"]
    for (var i = 0; i < itemsA.length; i++) {
        var ia = itemsA[i]
        var ib = itemsB[i]
        if (!ia || typeof ia !== "object" || Array.isArray(ia)) return false
        if (!ib || typeof ib !== "object" || Array.isArray(ib)) return false
        for (var j = 0; j < fields.length; j++) {
            var f = fields[j]
            var va = ia[f] === undefined || ia[f] === null ? "" : ia[f]
            var vb = ib[f] === undefined || ib[f] === null ? "" : ib[f]
            if (va !== vb) return false
        }
    }
    return true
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

function overCap(s, cap) {
    var limit = typeof cap === "number" && isFinite(cap) ? cap : MAX_BYTES
    if (typeof s !== "string") return false
    if (s.length > limit) return true
    return utf8Length(s) > limit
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

    var cap = maxBytesForUrl(url)
    var capLabel = Math.round(cap / 1024) + " KiB"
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
            if (isFinite(len) && len > cap) return fail("Refused: response larger than " + capLabel + ".")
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
            if (overCap(text, cap)) { text = ""; return fail("Refused: response larger than " + capLabel + ".") }
            finish("", typeof text === "string" ? text : "")
        }
    }

    handle.checkBuffer = function () {
        if (handle.finished) return
        var state = xhr.readyState
        if (state !== 3 && state !== 4) return
        if (overCap(xhr.responseText, cap)) fail("Refused: response larger than " + capLabel + ".")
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
