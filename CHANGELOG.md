# Changelog

## Unreleased · v1.2.0

- Adopted the layered-photo Folio mark for the site icon, sign-in screen, and documentation.
- Added English and Simplified Chinese UI, per-account language settings and a device-level sign-in selector. Existing accounts without a locale keep their Chinese UI. Newly created accounts follow the system by default.
- Added a local-disk Compose profile with a private PostgreSQL database, one-time migrations, an interactive admin setup and a separate preview worker.
- Added a bilingual tour, installation and recovery guides, contribution and security guidance, and software notices.

### Upgrade notes

The database schema version remains 2. Both existing forward migration guards recognize the new dedicated `folio_selfhost` schema. Existing installations keep their namespace. No automatic transfer between an existing TOS deployment and a new Compose library is provided. Keep the API, worker, and frontend on the same revision. Make a tested backup before upgrading.

## Earlier development

- **1.1.1** · Large-library navigation, timestamp-aware Quick Look, fixed selections and updates. [Engineering notes](docs/v1.1.1/README.md)
- **1.1** · Upload rules, collections, internal links, delivery, guided tour and live wallpapers. [Product notes](docs/v1.1/README.md)
