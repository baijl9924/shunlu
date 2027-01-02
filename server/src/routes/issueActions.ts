import { Hono } from 'hono';
import { registerHandleRoutes } from './issueActions/handle.js';
import { registerPassabilityRoutes } from './issueActions/passability.js';
import type { IssueActionDeps } from './issueActions/shared.js';
import { registerUpdateRoutes } from './issueActions/updates.js';
import { registerWalkthroughRoutes } from './issueActions/walkthrough.js';

export type { IssueActionDeps } from './issueActions/shared.js';

export function registerIssueActionRoutes(app: Hono, deps: IssueActionDeps = {}): Hono {
  registerUpdateRoutes(app, deps);
  registerPassabilityRoutes(app);
  registerHandleRoutes(app, deps);
  registerWalkthroughRoutes(app, deps);
  return app;
}

export function createIssueActionRoutes(deps: IssueActionDeps = {}): Hono {
  return registerIssueActionRoutes(new Hono(), deps);
}

export const issueActionRoutes = createIssueActionRoutes();
