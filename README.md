# SpaceX Launches

SpaceX Launches is a strictly unofficial Omarchy bar plugin that shows SpaceX-operated launches from Launch Library 2 / The Space Devs. It is not affiliated with, endorsed by, or supported by SpaceX.

![SpaceX Launches panel preview](preview.png)

Plain QML and JavaScript for Omarchy 4.x. It writes no files, uses no API keys, and performs no background polling while closed.

## Install

```sh
omarchy plugin add https://github.com/advocu/omarchy-spacex-launches --enable
```

The widget defaults to the `right` section of the bar.

## Behaviour

- **UTC header and today filter**: The panel header displays the current UTC date (explicitly labelled `UTC`) and filters launches by their `net` UTC calendar date.
- **Today or upcoming fallback**: When today (UTC) has SpaceX-operated launches (`launch_service_provider.id === 121`), all of today's SpaceX flights are listed in numbered order (`1, 2, 3, ...`). When today (UTC) has zero SpaceX launches, the panel clearly labels that today has none and falls back to showing up to 5 upcoming SpaceX launches.
- **More and Official buttons**: Clicking **More** (or pressing `Enter` on a selected row) opens `https://spacelaunchnow.me/launch/{slug}` in your browser after validating the slug, falling back to `https://www.spacex.com/launches/` if the slug is missing or invalid. When the secondary detailed payload provides a verified `https://(www.)spacex.com/launches/<path>` link in `info_urls`, a smaller **Official** button appears directly below **More**; when no verified SpaceX mission page is present, **Official** is hidden and **More** remains on every row. It never opens the Launch Library 2 API `url` field or arbitrary hosts.
- **Keyboard navigation**: `Up` / `Down` move row selection, `Enter` opens **More** for the selected row, `Esc` closes the panel, and `Tab` / `Shift+Tab` switches bar panels.

## Network and privacy

- **Two-stage requests**: In-process Qt `XMLHttpRequest` (`GET` only, `Accept: application/json`) to two exact allowlisted Launch Library 2 URLs on `ll.thespacedevs.com`:
  1. Primary: `https://ll.thespacedevs.com/2.3.0/launches/upcoming/?lsp__id=121&limit=10` (normal mode, **256 KiB** cap).
  2. Secondary (non-blocking, fired only after primary success): `https://ll.thespacedevs.com/2.3.0/launches/upcoming/?lsp__id=121&mode=detailed&limit=5` (**512 KiB** cap). Any failure, timeout, over-cap response, redirect, or invalid JSON in the secondary request is swallowed silently and leaves the loaded primary list intact.
  Any other URL or redirect off `https://ll.thespacedevs.com/2.3.0/launches/upcoming/` is refused.
- **When**: Fetches only when the panel opens or when you click **Refresh**, backed by a **30-minute** process-wide in-memory cache (`Launches.js` `.pragma library` — no files written, so uninstall leaves nothing).
  - **Fresh (< 30 minutes)**: Opening the panel renders immediately with **0** requests. If the panel was previously closed mid-enrichment, reopening runs only the missing secondary request.
  - **Stale-While-Revalidate (>= 30 minutes)**: Opening the panel still shows the last cached list immediately while **Refresh** shows `Updating…`. A failed revalidation keeps the cached list visible with a short inline error note.
  - **Manual Refresh**: Bypasses the 30-minute TTL, debounced for **15 seconds** to prevent accidental double-clicks.
  - **Secondary skip**: The detailed (`mode=detailed`, `limit=5`) request is skipped when every visible row has already been checked for an Official link, including rows with none found. Only an unchecked launch id triggers a re-check. After a successful detailed response, the SpaceX ids it returned and the rows that were visible when that request started are marked checked (a failed detailed fetch marks nothing), so a later row that moves into the visible five and was never checked still gets its Official check once. Nothing runs while the panel is closed.
- **Size and time limits**: Primary responses are capped at 256 KiB and detailed responses at 512 KiB (checked at headers, while loading, via a 100 ms in-flight watchdog, and before parsing). Requests time out after 10 seconds with no automatic retries.

## Attribution

Launch data is provided at runtime by **Launch Library 2 / The Space Devs**. This plugin is strictly unofficial and is not affiliated with, endorsed by, or supported by SpaceX.

## Remove

```sh
omarchy plugin remove io.github.advocu.spacex-launches
```

## Check a local copy

```sh
omarchy plugin validate ./omarchy-spacex-launches
qmllint -I "$OMARCHY_PATH/shell" BarWidget.qml Panel.qml
```

## License

MIT. See [LICENSE](LICENSE).
