import type { CollectionManagementRouteOptions } from "./collectionManagementRouteTypes.js";
import { registerCollectionOverdueRoutes } from "./collectionOverdueRouteModule.js";
import { registerCollectionActionMutationRoutes } from "./collectionActionMutationRouteModule.js";
import { registerCollectionSummaryRoutes } from "./collectionSummaryRouteModule.js";
import { registerCollectionAssignmentRoutes } from "./collectionAssignmentRouteModule.js";

function registerCollectionManagementRoutes(options: CollectionManagementRouteOptions) {
  registerCollectionOverdueRoutes(options);
  registerCollectionActionMutationRoutes(options);
  registerCollectionAssignmentRoutes(options);
  registerCollectionSummaryRoutes(options);
}

export {
  registerCollectionManagementRoutes,
};
