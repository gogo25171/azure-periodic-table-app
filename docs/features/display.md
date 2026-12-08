# Table display and theme

## The whole table fits the window

On a computer the table (tiles and category legend) is shrunk with a CSS
`transform: scale(...)` so that it fits both the width and the height left
under the header: the page does not scroll. The hook is `useFitToWindow` in
`src/components/periodic-table.tsx`; the scale rules live in
`src/lib/fit-scale.ts` and are pinned by `tests/fit-scale.test.mjs`:

| Rule | Value |
| --- | --- |
| Never enlarge the table | scale at most `1` |
| Fit the width | always |
| Fit the height | on windows wider than 768 px, and in full screen |
| Smallest scale for the height alone (`MIN_HEIGHT_SCALE`) | `0.6`: below it, a little vertical scrolling beats unreadable tiles |
| Smallest scale overall (`MIN_SCALE`) | `0.5`: phones scroll sideways instead |

The available height is the window height minus the top of the table and the
page paddings under it. The scale is recomputed when the window, the header
(provider, language) or the dataset changes.

Short windows, such as a laptop screen of 768 or 900 px minus the browser bars,
match the `short` Tailwind screen (`max-height: 860px`, in
`tailwind.config.js`): the page padding, the title block and the toolbar get
compact and the subtitle is hidden, which leaves more room to the tiles.

!!! note "PNG export"
    The transform only exists on the page. `src/components/download.tsx`
    removes it from the copy that html2canvas rasterizes (`onclone`), so the
    exported image keeps the natural size of the table whatever the window size.

## Theme

The theme menu in the header (and in the mobile menu) offers three choices:

- **Light** and **Dark** force the theme.
- **System** follows the operating system, and switches by itself when the OS
  does (a dark mode at night, for instance). It is the default on a first visit.

The choice is stored by [next-themes](https://github.com/pacocoursey/next-themes)
in `localStorage` (`theme`). The menu icon shows the *choice* (a screen for
System), while the page colours follow the *applied* theme (`resolvedTheme`);
in System mode the menu label also names the applied theme. The component is
`src/components/theme-selector.tsx`.

## Small conveniences

- **`/`** focuses the search box from anywhere on the page (not while typing in
  a field), see `src/lib/keyboard.ts`.
- When a search matches no resource, a message says so over the greyed-out
  table instead of leaving an empty-looking grid.
- Tiles grow and lift on hover and on keyboard focus (Tab), with a visible focus
  ring. The animation is turned off for visitors whose system asks for reduced
  motion (`prefers-reduced-motion`); the tiles still grow, without transition.
