import path from 'node:path';
import { readFile } from 'node:fs/promises';

import { PostgreSqlContainer } from '@testcontainers/postgresql';
import postgres from 'postgres';

import { migrateDatabase } from '../db/migrate';

/**
 * Stryker copies the workspace into a sandbox without the repository-root
 * SQL files, so the mutation script stages them and names the directory here.
 */
async function readSqlFixture(name: string, repositoryPath: string) {
  const staged = process.env['STEAD_STRYKER_SQL_FIXTURE_DIR'];

  if (staged !== undefined) return readFile(path.resolve(staged, name), 'utf8');

  return readFile(path.resolve(process.cwd(), '../..', repositoryPath), 'utf8');
}

/** The roles production uses and an empty database owned by `app`. */
async function createRolesAndDatabase(superuserUrl: string): Promise<void> {
  const clusterAdmin = postgres(superuserUrl, { max: 1 });

  try {
    await clusterAdmin.unsafe(
      `CREATE ROLE app LOGIN PASSWORD 'app' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
    );
    await clusterAdmin.unsafe(
      `CREATE ROLE app_rls WITH NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE`,
    );
    await clusterAdmin.unsafe(`CREATE DATABASE stead_test OWNER app`);
  } finally {
    await clusterAdmin.end();
  }
}

/**
 * The superuser-only extension first, then every migration as `app`, then the
 * function owner `app` must never be able to set itself.
 */
async function migrate(superuserUrl: string, appUrl: string): Promise<void> {
  const superuser = postgres(superuserUrl, { max: 1 });

  try {
    await superuser.unsafe(
      await readSqlFixture(
        '03-vector-extension.sql',
        'docker/postgres/initdb/03-vector-extension.sql',
      ),
    );
    await superuser.unsafe(`ALTER SCHEMA public OWNER TO app`);

    const migrator = postgres(appUrl, { max: 1 });

    try {
      await migrateDatabase(
        migrator,
        path.resolve(process.cwd(), 'src/db/migrations'),
      );
    } finally {
      await migrator.end();
    }

    await superuser.unsafe(
      await readSqlFixture(
        'rls-function-owner.sql',
        'docker/postgres/rls-function-owner.sql',
      ),
    );
  } finally {
    await superuser.end();
  }
}

/**
 * Starts a Postgres container with the production privilege model and every
 * migration applied, for a `*.query.unit.test.ts` file that the mutation run
 * can execute. Returns the `app` role's URL, which RLS applies to.
 */
export async function startMigratedPostgres(): Promise<{
  url: string;
  stop: () => Promise<void>;
}> {
  const container = await new PostgreSqlContainer(
    'pgvector/pgvector:pg17@sha256:cf134a767f474095eeba57e0117be8e568e011a63f33fbf252f14c9b760f8e6f',
  ).start();

  await createRolesAndDatabase(container.getConnectionUri());

  const superuserUrl = new URL(container.getConnectionUri());

  superuserUrl.pathname = '/stead_test';

  const appUrl = new URL(superuserUrl.href);

  appUrl.username = 'app';
  appUrl.password = 'app';

  await migrate(superuserUrl.href, appUrl.href);

  return { url: appUrl.href, stop: async () => void (await container.stop()) };
}
