// Vercel interprets exit 0 as "ignore this build" and exit 1 as "build".
// Production and main must remain deployable; PR preview builds are disabled.
const environment = process.env.VERCEL_ENV;
const branch = process.env.VERCEL_GIT_COMMIT_REF;
if (environment === 'production' || branch === 'main') {
  console.log('Building production or main deployment.');
  process.exit(1);
}
if (environment === 'preview' && branch) {
  console.log('Skipping non-main preview deployment.');
  process.exit(0);
}
// If Vercel cannot identify the context, build rather than suppress a release.
console.log('Deployment context is unknown; building.');
process.exit(1);
