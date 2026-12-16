# Security reporting

Please keep sensitive reports private. Use **Security → Report a vulnerability** on GitHub if that option is available. If it is unavailable, open a public issue titled “Private security contact requested” without technical details or personal information. Wait for the maintainer to arrange a private channel before sending the report.

Include the revision, deployment profile, affected role, expected behavior, observed impact and a minimal example using synthetic assets. Do not include database dumps, browser profiles, production addresses, credentials, original team files or signed links.

## Self-hosting

Keep private media outside the web root and database ports internal. Use HTTPS for remote access. Retain backups of both database and files. Keep your runtime, media tools and dependencies updated. Consult the [self-hosting guide](docs/guide/self-host.md) before an upgrade.

Security fixes will be documented in the [changelog](CHANGELOG.md). This project does not currently publish a response-time guarantee or a long-term support schedule.
