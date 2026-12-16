/** Creates catalogue response handlers for the supplied read service. */
function createCatalogueController(catalogueService) {
  /** Returns the public homepage data. */
  async function getHome(request, response) {
    const data = await catalogueService.getHome(request.validatedQuery.limit);
    response.status(200).json({ success: true, data });
  }

  // Return the next ranked Home row without reloading other sections.
  async function getTrendingPage(request, response) {
    const data = await catalogueService.getTrendingPage(request.validatedQuery);
    response.json({ success: true, data });
  }

  /** Returns active categories using the requested page window. */
  async function getCategories(request, response) {
    const data = await catalogueService.getCategories(request.validatedQuery);
    response.status(200).json({ success: true, data });
  }

  /** Returns a filtered page of published dramas. */
  async function getDramas(request, response) {
    const data = await catalogueService.getDramas(request.validatedQuery);
    response.status(200).json({ success: true, data });
  }

  /** Returns a paginated title/tag search result for published dramas. */
  async function searchDramas(request, response) {
    const data = await catalogueService.searchDramas(request.validatedQuery);
    response.status(200).json({ success: true, data });
  }

  /** Returns one published drama by identifier. */
  async function getDramaById(request, response) {
    const data = await catalogueService.getDramaById(request.validatedParams.dramaId);
    response.status(200).json({ success: true, data });
  }

  /** Returns a page of ready episodes for a published drama. */
  async function getDramaEpisodes(request, response) {
    const data = await catalogueService.getDramaEpisodes(
      request.validatedParams.dramaId,
      request.validatedQuery,
    );
    response.status(200).json({ success: true, data });
  }

  return {
    getHome,
    getTrendingPage,
    getCategories,
    getDramas,
    searchDramas,
    getDramaById,
    getDramaEpisodes,
  };
}

module.exports = { createCatalogueController };
