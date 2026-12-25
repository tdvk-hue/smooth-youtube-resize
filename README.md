# Smooth YouTube Resize

A tiny Chrome extension that fixes YouTube lagging, freezing and stuttering while you resize the browser window.

If YouTube falls behind when you drag a window edge, freezes for a moment every time you start, or drops out of full screen when you make the window narrower, this is for you. It is especially noticeable with tiled or snapped windows on Linux (Hyprland, KDE, GNOME), but the cause is in YouTube, not in your desktop.

## Before and after

New page pictures drawn while the window is being resized, video playing, after 3 seconds of rest:

| Normal watch page | First new picture | Pictures per second, first 0.4 s | After that | Longest freeze |
|---|---|---|---|---|
| YouTube as it is | 118 ms | 8 | 15 | 156 ms |
| With this extension | **21 ms** | **44** | **51** | **34 ms** |

With the video alone filling the window, the extension gave 60-65 pictures per second and a first picture after 23 ms. There is no "before" number for that, because YouTube threw the video out of full screen as soon as the window got narrower.

Medians of 5 runs, Chrome 159, one wide window, on a test screen that shows about 60 pictures per second. In a grid of four smaller windows on a faster test screen it reached 90-120. Your numbers will differ; the narrower the window, the smaller the gain.

## Install

1. Download this repository (**Code → Download ZIP**) and unpack it, or `git clone` it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Reload your YouTube tabs.

Needs Chrome 111 or newer. Other Chromium browsers (Brave, Edge, Vivaldi) should work but are untested. It asks for no permissions, collects nothing, and runs only on `www.youtube.com`.

## What was wrong

A page does its layout, styles and scripts on one main thread. While you drag, YouTube fills that thread:

- **It rebuilds its whole layout, 80-100 ms at a time, whenever the width crosses certain limits.** This comes from media query listeners, not `resize` events, so throttling `resize` does not help. It is the freeze at the start of a drag, and it is also what throws a full-screen video back out.
- It answers every single size with its own resize handlers and `ResizeObserver` callbacks, about 20 style passes per size.
- It starts loading and building comments and suggestions as they slide into view.
- The browser restyles parts of the page nobody can see.

## What it does

The browser's own CSS already resizes the page live. So while the size keeps changing, the extension holds YouTube's reactions back (resize events, size-related media queries, `ResizeObserver`, `IntersectionObserver`). Once the window has been still for 0.2 seconds they run with the final size, in small slices. Cards and comments outside the window are skipped with `content-visibility`, and so is the page behind a video that fills the window.

No screenshots, no stretching of old pictures, no lower video quality.

## Good to know

- YouTube regroups its columns when you stop, not during the drag. Going from wide to narrow, the suggestions column can hang outside the window until then.
- Shorts are left as they are.
- Tested logged out on the watch page, search, a channel page, Shorts and a live stream with chat. The logged-in front page, mini player and picture-in-picture have not been tested.
- YouTube changes often. If something looks wrong, turn the extension off to compare, and open an issue with your Chrome version and the page.

## Test

Open `test/index.html` in Chrome. It resizes a small frame and checks 18 things, such as held-back work arriving exactly once.

## License

MIT
