/** The only database names these tests may erase. */
const DISPOSABLE_DATABASES = ['sp_e2e', 'sp_test', 'stashboard_test'];

export function assertDisposableDatabase(
  databaseUrl: string | undefined,
): void {
  const name = databaseUrl
    ? decodeURIComponent(new URL(databaseUrl).pathname.slice(1))
    : '';
  if (!DISPOSABLE_DATABASES.includes(name)) {
    throw new Error(
      `Refusing to run end-to-end tests against database "${name}": they erase it. Point DATABASE_URL at a database named ${DISPOSABLE_DATABASES.join(', ')}.`,
    );
  }
}
