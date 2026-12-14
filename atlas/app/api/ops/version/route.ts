// What this deployment is running: the git commit and ref it was built from, and
// when. Written by the deploy (wrangler --var, see .github/workflows/deploy-staging.yml),
// so "whose code is on staging?" has an answer without asking around.
//
// Public on purpose: a commit hash, a branch name and a timestamp reveal nothing,
// and the deploy workflow's smoke test reads it without credentials.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    {
      sha: process.env.DEPLOY_SHA || null,
      ref: process.env.DEPLOY_REF || null,
      deployedAt: process.env.DEPLOYED_AT || null,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
