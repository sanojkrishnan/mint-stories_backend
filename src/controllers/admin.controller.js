/** Creates request handlers for admin login and CRUD operations. */
function createAdminController(adminService) {
  /** Authenticates admin credentials and returns an admin-only token. */
  async function login(request, response) {
    const data = await adminService.login(request.validatedBody);
    response.status(200).json({ success: true, data });
  }

  /** Lists paginated documents from the selected admin resource. */
  function list(resource) {
    /** Returns a paginated resource list. */
    return async function listResource(request, response) {
      const data = await adminService.list(adminService.modelFor(resource), request.validatedQuery);
      response.status(200).json({ success: true, data });
    };
  }

  /** Returns one document from the selected admin resource. */
  function get(resource) {
    /** Returns the requested resource document. */
    return async function getResource(request, response) {
      const data = await adminService.get(
        adminService.modelFor(resource),
        request.validatedParams.id,
      );
      response.status(200).json({ success: true, data });
    };
  }

  /** Creates one document in the selected admin resource. */
  function create(resource) {
    /** Creates a resource document from its validated body. */
    return async function createResource(request, response) {
      const data = await adminService.create(
        adminService.modelFor(resource),
        request.validatedBody,
      );
      response.status(201).json({ success: true, data });
    };
  }

  /** Updates one document in the selected admin resource. */
  function update(resource) {
    /** Applies validated changes to a resource document. */
    return async function updateResource(request, response) {
      const data = await adminService.update(
        adminService.modelFor(resource),
        request.validatedParams.id,
        request.validatedBody,
      );
      response.status(200).json({ success: true, data });
    };
  }

  /** Deletes one document from the selected admin resource. */
  function remove(resource) {
    /** Deletes the requested resource document. */
    return async function removeResource(request, response) {
      const data = await adminService.remove(
        adminService.modelFor(resource),
        request.validatedParams.id,
      );
      response.status(200).json({ success: true, data });
    };
  }

  // Revoke the signed session selected by authentication middleware.
  async function logout(request, response) {
    const data = await adminService.logout(request.adminSession);
    response.json({ success: true, data });
  }

  return { login, logout, list, get, create, update, remove };
}

module.exports = { createAdminController };
