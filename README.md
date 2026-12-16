<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

![Folio — Your creative library, in your hands. The library, a shot at 00:18 and the delivery checklist](docs/showcase/en/tide.webp)

<p align="center">
  <strong>Folio is an open-source, self-hosted digital asset manager for creators and creative teams.</strong>
</p>

<p align="center">
  <a href="docs/showcase/README.md">Product tour</a> ·
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="docs/guide/usage.md">User guide</a> ·
  <a href="docs/guide/self-host.md">Self-hosting</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="AGPL-3.0-only" src="docs/showcase/license.svg"></a>
  <a href="compose.yaml"><img alt="Docker Compose" src="docs/showcase/compose.svg"></a>
</p>

## From inspiration to delivery

**71 assets. One 26-second film.** The editor at Coast Studio needs the moment a wave hits the rocks. The person publishing the film needs the final cut, two covers and a caption. Follow both through this fictional studio’s library.

### 01 · Find the wave

Choose the `Coast` tag to narrow the library to [27 matches](docs/showcase/en/find.gif). Move across a video thumbnail to scrub. When you see the shot, double-click to open the player paused at that point. Press `Esc` to return to your selection.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/en/preview.jpg">
    <img width="768" src="docs/showcase/en/scrub.gif" alt="Scrub to 00:18 on the thumbnail and double-click to open the paused player">
  </picture>
</p>

### 02 · Send the editor straight to 00:18

Pick three shots from across the library and [drag them into a team collection](docs/showcase/en/collect.gif). The originals stay where they are while you work on the shortlist together.

Choose **Copy link at current time** in the player. A teammate with access can sign in and land on the wave at `00:18`. The link still works if someone moves or renames the file.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/en/share.jpg">
    <img width="800" src="docs/showcase/en/share.gif" alt="Copy a timestamp link and open the same wave on another authorized account">
  </picture>
</p>

### 03 · Hand off the film, covers and caption

Open **Delivery** in the project folder. Check the video, landscape cover, portrait cover and caption together. Resolve missing, ambiguous or restricted items before the handoff. Your teammate can copy just the caption or download the whole package.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/en/delivery.jpg">
    <img width="608" src="docs/showcase/en/delivery.gif" alt="Check the film, two covers and caption, then copy the caption">
  </picture>
</p>

<details>
<summary>Try this folder layout for your own project</summary>

```text
Coastal Escape/
└── Release/
    ├── Coastal Escape.mp4
    ├── Release Landscape Cover.png
    ├── Release Portrait Cover.png
    └── Release Caption.txt
```

Keep one release per folder. Include `cover` in image names so Folio can sort them by orientation. For the caption, use a `.txt` or `.md` file with `caption` or `copy` in its name. [See the delivery screen](docs/showcase/en/delivery.jpg)

</details>

## Why Folio

When you work alone, the same clip can belong to several private collections. Taking it off a shortlist leaves the original intact. When you work with others, share a collection, a precise moment or a complete release package.

**What happens if someone reuploads a blocked clip under a new name?** When an admin marks an asset **Do not use**, the restriction applies to identical copies. Members cannot download either original, even inside a ZIP.

![Five usage states and an example of two identical files with different names sharing a download restriction](docs/showcase/en/usage.webp)

**Used** records a team decision. Check publishing rights separately.

<details>
<summary>How does Folio fit alongside Eagle, Immich, Google Drive and video review tools?</summary>

| If your main task is… | Start with |
| --- | --- |
| Collecting visual references and organizing design files and fonts | [Eagle](https://en.eagle.cool/) |
| Automatically backing up phone albums to your own server | [Immich](https://docs.immich.app/overview/quick-start/) |
| Sharing general files and linking to a moment in a video | [Google Drive](https://support.google.com/drive/answer/2423694?hl=en&co=GENIE.Platform%3DDesktop) |
| Getting frame-specific feedback, comparing cuts and requesting approval | [FreeFrame](https://github.com/Techiebutler/freeframe#readme) |
| Choosing shots, managing usage restrictions and packaging a film with its covers and copy in a self-hosted library | [Folio product tour](docs/showcase/README.md) |

Eagle also supports hover previews and Google Drive can share a video timestamp. Choose Folio when you want to keep shot selection, team collections and delivery in one library on your own server.

</details>

## Inside the workspace

Press Space to preview, use the arrow keys to browse and hit `Esc` to return. On a narrow screen you can still find, preview, upload and download files. Each member can choose a language, theme and sign-in wallpaper.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/showcase/en/workspace-dark.webp">
  <img src="docs/showcase/en/workspace.webp" width="100%" alt="Coast Studio in the desktop workspace and the narrow browser grid">
</picture>

[Light workspace](docs/showcase/en/library.jpg) · [Dark workspace](docs/showcase/en/library-dark.jpg) · [Narrow layout](docs/showcase/en/mobile.jpg) · [Four coastal wallpapers](docs/showcase/en/wallpaper.gif)

![Preview modes for images, video, audio, PDF, text and ZIP archives](docs/showcase/en/formats.webp)

| Task | What you can do |
| --- | --- |
| Import | Drop files or folders, paste from the clipboard and preview batch names. Keep different files with the same name. |
| Resume | Re-select the source in the same browser and account. Folio reuses uploaded parts after checking name, size and digest. |
| Search | Combine names, original identifiers, notes and tags with folder, uploader, date, format and status filters. |
| Organize | Drag to select, rename in batches and undo moves. Keep personal favorites and private collections. |
| Preview | Zoom images, scrub video, change playback speed, inspect audio waveforms, page through PDFs, read text and browse ZIP contents. |
| Collaborate | Assign viewers and editors to team collections. Link to files, folders, collections and video timestamps. |
| Deliver | Check release files, download one item, copy the caption or collect ZIP packages from a reviewed list. |
| Administer | Manage accounts and shared tags, review activity and restore deleted items from the trash within 30 days. |

[User guide and shortcuts](docs/guide/usage.md) · [All demos and stills](docs/showcase/README.md)

## Quick start

For a fresh local library, install Git, Docker and the Compose v2 plugin. We recommend Docker Engine 28 or newer. The first build downloads dependencies. You don’t need a cloud storage account. Already running Folio? [Back up before upgrading](docs/guide/self-host.md#back-up-and-restore).

```bash
git clone https://github.com/ZsTs119/folio.git folio
cd folio
docker compose --parallel 1 up -d --build
docker compose --parallel 1 ps -a
```

Wait for `migrate` to exit with code 0, `api` to become healthy and `worker` to start. On an empty instance, create the first admin.

```bash
docker compose --parallel 1 exec api setup-admin
```

Set a temporary password in the terminal. Open [Folio on this computer](http://127.0.0.1:18674/folio/), sign in as `admin` and change the password.

On your first visit, open **Explore Folio** from the account menu in the lower left. Practice scrubbing and sharing with built-in examples that leave your library untouched. Or upload your own clip and double-click a frame as you scrub.

## Storage and architecture

The default Compose setup keeps originals and previews in the private `library` volume. PostgreSQL tracks assets, folders and jobs. The Go API checks access, a separate worker runs FFmpeg to build previews, and the browser runs the React and TypeScript client.

```mermaid
flowchart LR
    browser["Browser · React"] --> api["Go API"]
    api --> db[(PostgreSQL)]
    api --> files[("Private files")]
    worker["Media worker · FFmpeg"] --> db
    worker --> files
```

Back up both the database and the files. The default port binds to loopback. Configure an HTTPS reverse proxy and the external origin before granting remote access. [Self-hosting guide](docs/guide/self-host.md) · [Development setup](CONTRIBUTING.md#development)

## FAQ

<details>
<summary>Can I start alone and add a team later?</summary>

Yes. Start with one account and private collections. An admin can add accounts in **Settings → Members**. Members share a library. Your private collections remain visible only to you.

</details>

<details>
<summary>Can a client open a link without an account?</summary>

Recipients must sign in and already have access. A link takes them to the asset without granting new permissions. Public registration is disabled.

</details>

<details>
<summary>Can I keep originals on a NAS?</summary>

Set `FOLIO_STORAGE` to a mounted private directory. Test writes, renames, disconnects and recovery on your hardware first. Changing the mount won’t move existing files. No specific NAS model has been validated. [Storage and access](docs/guide/self-host.md#storage-and-access)

</details>

<details>
<summary>Can I preview Office documents?</summary>

You can store and download Office files. To read one in the browser, export a PDF and upload it alongside the original.

</details>

## Get involved

[Describe a workflow](https://github.com/ZsTs119/folio/issues/new?template=feature.yml) you’d like Folio to support or [report a bug](https://github.com/ZsTs119/folio/issues/new?template=bug.yml) with synthetic examples. For sensitive reports, follow the [security policy](SECURITY.md).

[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Demo credits](docs/showcase/README.md#credits) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Copyright © 2026 ZsTs119. Folio code is licensed under [AGPL-3.0-only](LICENSE). If you deploy a modified version, point `FOLIO_SOURCE_URL` at its complete corresponding source.
