#include <manager/admin_tools/routes.hpp>

#include <crow/json.h>

#include <manager/auth/auth.hpp>
#include <manager/config.hpp>

namespace ADMIN_TOOLS {
namespace {

crow::response authorization_response(const crow::request& req) {
  if (!CONFIG::function_enabled("browser"))
    return crow::response(404);
  const std::string origin = req.get_header_value("Origin");
  if (!origin.empty() && !CONFIG::is_origin_allowed(origin))
    return crow::response(403);
  const auto principal = AUTH::principal_from_request(req);
  if (!principal)
    return crow::response(401);
  if (!principal->is_admin())
    return crow::response(403);
  return crow::response(204);
}

} // namespace

void setup(App& app) {
  CROW_ROUTE(app, "/req/browser/authorize")
      .methods(crow::HTTPMethod::GET)
      ([](const crow::request& req) {
        return authorization_response(req);
      });
}

} // namespace ADMIN_TOOLS
