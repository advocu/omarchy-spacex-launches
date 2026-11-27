# SpaceX Launches

SpaceX Launches is a strictly unofficial Omarchy bar plugin that shows SpaceX-operated launches from Launch Library 2 / The Space Devs. It is not affiliated with, endorsed by, or supported by SpaceX.

Plain QML and JavaScript for Omarchy 4.x. It writes no files, uses no API keys, and performs no background polling while closed.

## Install

```sh
omarchy plugin add https://github.com/advocu/omarchy-spacex-launches --enable
```

The widget defaults to the `right` section of the bar.

## Behaviour

- **UTC header and today filter**: The panel header displays the current UTC date (explicitly labelled `UTC`) and filters launches by their `net` UTC calendar date.
- **Today or upcoming fallback**: When today (UTC) has SpaceX-operated launches (`launch_service_provider.id === 121`), all of today's SpaceX flights are listed in numbered order (`1, 2, 3, ...`). When today (UTC) has zero SpaceX launches, the panel clearly labels that today has none and falls back to showing up to 5 upcoming SpaceX launches.
- **More button**: Clicking **More** (or pressing `Enter` on a selected row) opens `https://spacelaunchnow.me/launch/{slug}` in your browser after validating the slug, falling back to `https://www.spacex.com/launches/` if the slug is missing or invalid. It never opens raw URLs from the API JSON payload.
- **Keyboard navigation**: `Up` / `Down` move row selection, `Enter` opens **More** for the selected row, `Esc` closes the panel, and `Tab` / `Shift+Tab` switches bar panels.

## Network and privacy

- **Requests**: In-process Qt `XMLHttpRequest` (`GET` only) to the single exact URL `https://ll.thespacedevs.com/2.3.0/launches/upcoming/?lsp__id=121&limit=10` with `Accept: application/json`. Any other URL or redirect off `ll.thespacedevs.com` / `/2.3.0/launches/upcoming/` is refused.
- **When**: Fetches only when the panel opens or when you click **Refresh**, with a 10-minute in-memory cache and cooldown. Nothing runs while the panel is closed.
- **Size and time limits**: Responses are capped at 256 KiB (checked at headers, while loading, via a 100 ms in-flight watchdog, and before parsing). Requests time out after 10 seconds with a visible error and no automatic retries.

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
