<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/svg/folio-horizontal-white.svg">
    <img src="docs/brand/svg/folio-horizontal.svg" width="228" alt="Folio">
  </picture>
</p>

<h3 align="center">A self-hosted media library for creative teams</h3>

<p align="center">Find the shot, share the exact moment, and deliver the film, covers, and copy together.</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a>　 /　<a href="#quick-start">Quick start</a> · <a href="docs/showcase/README.md">Product tour</a> · <a href="docs/guide/self-host.md">Self-hosting</a> · <a href="CONTRIBUTING.md">Contribute</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/showcase/en/library-dark.jpg">
    <img src="docs/showcase/en/library.jpg" width="100%" alt="Folio showing project folders, a grid of footage and artwork, and details for the selected film">
  </picture>
</p>

## “Use the wave at 00:18.”

Move across a video thumbnail to scrub. Double-click to open the frame you just saw, then copy a timestamp link for your editor. They sign in and land on the same moment. Press `Esc` to return to the shoot with your selection intact.

<p align="center"><img src="docs/showcase/en/scrub.gif" width="768" alt="Scrubbing Coastal Escape to 00:18 and opening the player at that point"></p>

## Quick start

For a fresh local library, install Docker with Compose v2. Folio builds from source and stores your files locally. No cloud account is required.

```bash
git clone https://github.com/ZsTs119/patchx-note-matter.git folio
cd folio
docker compose --parallel 1 up -d --build
docker compose --parallel 1 exec api setup-admin
```

Enter a temporary password at the terminal. Open [Folio on this computer](http://127.0.0.1:18674/folio/), sign in as `admin`, then change the password. Invite your team from **Settings → Members** by creating accounts. There is no public registration.

Already have a library? [Back up and upgrade](docs/guide/self-host.md#back-up-and-restore) before switching versions. Keep the same Compose project name and storage path. Run `setup-admin` only on an empty instance.

## A shoot, from selects to delivery

| [Find the right shot](docs/showcase/en/find.gif) | [Make a shortlist](docs/showcase/en/collect.gif) |
| --- | --- |
| [![Search by tag and filter](docs/showcase/en/filter.jpg)](docs/showcase/en/find.gif) | [![Selecting assets across folders](docs/showcase/en/picks.jpg)](docs/showcase/en/collect.gif) |
| Search names, notes and tags. Combine a location with a date, file type or usage status. | Drag picks into a personal or team collection. Originals stay in their folders. |
| **[Share a moment](docs/showcase/en/share.gif)** | **[Check the handoff](docs/showcase/en/delivery.gif)** |
| [![Timestamp link in the player](docs/showcase/en/share.jpg)](docs/showcase/en/share.gif) | [![Video, two covers and caption in Delivery](docs/showcase/en/delivery.jpg)](docs/showcase/en/delivery.gif) |
| Links follow files when they move. The person opening a link still needs access. | Review the video, landscape and portrait covers, and caption. Download one file or the full ZIP. |

### Keep control of the originals

- **Resume uploads.** Re-select the source file after signing back in. Folio checks its name, size and digest before reusing completed parts.
- **Mark restricted media.** A content-level block also applies to duplicate uploads. Members cannot download a blocked original or include it in a ZIP.
- **Work in English or Simplified Chinese.** Set your language and theme independently. [Preview the four coastal wallpapers](docs/showcase/en/wallpaper.gif) or switch to still images.

## Under the hood

React and TypeScript power the workspace. A Go API serves the app and enforces access rules. A separate worker uses FFmpeg to generate previews. PostgreSQL holds the catalog. The default Compose installation keeps originals and previews in a private volume.

[User guide](docs/guide/usage.md) · [Storage and recovery](docs/guide/self-host.md) · [Development](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md)

## License and credits

Copyright © 2026 ZsTs119. Folio code is licensed under [AGPL-3.0-only](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) and [demo credits](docs/showcase/README.md#credits) for media and dependency terms. The gallery shows a fictional studio using an isolated library.
