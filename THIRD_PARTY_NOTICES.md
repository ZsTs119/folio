# Folio · Third-party notices

Folio uses the dependencies pinned in [go.mod](go.mod) and [web/package-lock.json](web/package-lock.json). The AGPL applies to Folio code. Dependencies, bundled media and their notices retain their respective terms.

The six-second tour clip derives from *Crashing waves in the San Juan Islands* by Nick Teague, BLM Oregon & Washington, under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). Folio cropped, color graded, resized, muted and re-encoded the excerpt. See [credits, source and changes](web/public/explore-credits.txt).

[Dependency notices](web/public/third-party.txt) list application modules and installed frontend dependencies. Optional native build tooling is excluded. PDF.js ships its own license with the bundled fonts, character maps and decoders. The media service invokes the host FFmpeg and ffprobe executables. Container builds use the Alpine FFmpeg package. Review the exact installed build, codecs, notices and source distribution requirements before redistributing binaries.

The Folio name, brand designs, wallpaper media and design references are separate from the software license. Do not assume a right to reuse these as a third-party brand or stock media. Content stored by users retains its original rights.
