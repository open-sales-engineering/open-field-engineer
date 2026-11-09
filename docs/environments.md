# Development and production databases

Development and production use separate private configuration files, PostgreSQL
databases, credentials, encryption keys, storage and client/server ports.
Named commands choose the environment explicitly; inherited database variables
and legacy `.env.local` do not override that choice.

| | Development | Production |
| --- | --- | --- |
| Private profile | `.env.development.local` | `.env.production.local` |
| Default database | `ofe_development` | `ofe` |
| Database host port | `55433` | `55432` |
| Compose project | `open-field-engineer-development` | `open-field-engineer` |
| PostgreSQL volume | `ofe-development-postgres` | Existing `ofe-postgres` |
| Host server data | `.ofe-data-development` | `.ofe-data-production` |
| Backend port | `4311` | `4310` |
| Web client | Vite on `5173`, proxying dev only | Built client on the production server |

The files are generated with mode `0600` and independent random credentials.
They are never committed or packaged. The development Compose file contains
only its isolated database and uses a new project/volume, so it does not stop or
reuse an older database container.

## Develop the app

```sh
npm ci
npm run dev:config
npm run dev:database
npm run db:migrate
npm run dev
```

Open `http://127.0.0.1:5173`. The dev server connects to `ofe_development`, not
the production database. Read the development bootstrap login locally from
`.env.development.local`.

`npm run server:dev` runs only the development backend. After building,
`npm run desktop:dev` connects a thin desktop client to the Vite origin using a
separate development client profile. No database URL or server key is passed
to Electron.

`npm run dev:database:stop` gracefully stops only the development database and
preserves its volume. Do not delete volumes to reset configuration.

## Run production

For a new conventional Compose deployment:

```sh
npm run prod:config
npm run prod:build
npm run prod:up
```

The production image build uses `--no-cache`. Migration and server services
select the production profile/database, and the built client uses the same
server. Production container business files retain the existing `ofe-documents`
volume mounted at `/data`; they are not development files.

For a host-based installation after the database is provisioned:

```sh
npm run prod:database
npm run db:migrate:prod
npm run build
npm start
```

`npm start` / `npm run server` use only `.env.production.local`.
`npm run desktop` connects to that production profile's public server URL.
Both fail clearly when the production profile is missing; they never fall back
to a dev database. Managed production databases may use another explicit name,
but never `ofe_development`.

The [protected Linux operator](operator-storage-recovery.md) still owns its
separate production configuration and pinned storage lifecycle. It is not a
development database manager and does not read these checkout profiles.

## Existing installations

**No data is moved, renamed, deleted or copied by configuration generation.**
Production's default database and conventional Compose volume/project names
remain `ofe`, `ofe-postgres` and `open-field-engineer`.

If your old `.env.local` config represents the existing production installation,
adopt it explicitly:

```sh
npm run prod:config -- --from-legacy
```

This preserves the old target, credentials, encryption key and data directory.
The legacy file is left unchanged. If it used the migration owner as runtime,
the adopted file provisions a distinct runtime role through the existing
migration command rather than giving HTTP that owner's authority.

For a genuinely new production installation when a legacy file happens to
exist, use `npm run prod:config -- --fresh`. Do not use this to replace an
existing installation's credentials. Existing environment files are validated
and preserved, not silently overwritten.

`npm run dev:config` always creates separate development configuration and never
imports the legacy file. There is no automatic cloning of production customers,
Career data, credentials, demo edits or files.

## Safety checks

The launcher validates the profile's environment marker and explicit database
name before starting. Runtime and migration roles must target the same database.
Dev/prod targets, keys, database passwords and data directories must be distinct.
Wrong-environment profiles or overlapping storage fail before application use.

HTTP server processes receive runtime database access only; migration/root
database credentials are removed from their environment. The thin desktop gets
only its public server URL and client settings. Development has separate session
and OAuth cookie names, so using dev and prod on the same host does not replace
the other environment's login.

Use `node scripts/environment.ts development describe` or the production
equivalent for a redacted summary. It prints no password, URL credential or
encryption key.

## Tests and CI

Tests use the development connection only to create UUID-named disposable
PostgreSQL databases. They never clear the development database or load the
production profile. An optional private `.env.test.local` may select a dedicated
loopback `ofe_test_...` base instead; off-loopback or production names are refused.

CI explicitly provisions `ofe_development` and generates its profile with
`npm run dev:config -- --from-environment`. Environment-based CI test URLs are
validated as development/test targets, not treated as implicit production access.

`npm run check`, browser tests and hidden desktop tests exercise the same
environment selection. The separation tests verify actual rendered Compose
configuration, independent records/cookies, legacy preservation and rejection
of inherited/wrong-environment targets.
