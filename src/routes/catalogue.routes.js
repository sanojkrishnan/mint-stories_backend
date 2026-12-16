const express = require('express');
const { createCatalogueController } = require('../controllers/catalogue.controller');
const {
  categoryListQuerySchema,
  dramaIdParamsSchema,
  dramaListQuerySchema,
  episodeListQuerySchema,
  homeQuerySchema,
  searchQuerySchema,
  validateParams,
  validateQuery,
} = require('../validators/catalogue.validator');
const { createCatalogueService } = require('../services/catalogue.service');

/** Creates public catalogue routes with an injectable read service. */
function createCatalogueRoutes({ catalogueService = createCatalogueService() } = {}) {
  const router = express.Router();
  const controller = createCatalogueController(catalogueService);

  router.get('/home/trending', validateQuery(categoryListQuerySchema), controller.getTrendingPage);
  router.get('/home', validateQuery(homeQuerySchema), controller.getHome);
  router.get('/categories', validateQuery(categoryListQuerySchema), controller.getCategories);
  router.get('/dramas', validateQuery(dramaListQuerySchema), controller.getDramas);
  router.get('/search', validateQuery(searchQuerySchema), controller.searchDramas);
  router.get(
    '/dramas/:dramaId',
    validateParams(dramaIdParamsSchema),
    controller.getDramaById,
  );
  router.get(
    '/dramas/:dramaId/episodes',
    validateParams(dramaIdParamsSchema),
    validateQuery(episodeListQuerySchema),
    controller.getDramaEpisodes,
  );

  return router;
}

module.exports = { createCatalogueRoutes };
