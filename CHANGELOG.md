# Changelog

## [0.1.1] - 2026-12-07

- Published to npm; README documents both npm and git installation.

## [0.1.0] - 2026-12-07

- Initial release: zero-config discovery of models from OpenAI-compatible gateways declared in `models.json` without a `models` array.
- Metadata fallback from Pi's built-in model catalog.
- Catalog persisted through Pi's model store; startup uses the stored catalog without network requests.
- Supports `$VAR`, `${VAR}` and `!command` values in `apiKey` and `headers`.
