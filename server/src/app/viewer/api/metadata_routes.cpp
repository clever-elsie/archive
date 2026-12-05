#include <app/viewer/api/route_registration.hpp>

#include <chrono>
#include <initializer_list>
#include <optional>

#include <app/viewer/api/common.hpp>
#include <app/viewer/manager.hpp>

namespace VIEWER::api {

void register_metadata_routes(App& app) {
  CROW_ROUTE(app, "/req/viewer/entries/<string>/metadata")
    .methods(crow::HTTPMethod::PATCH)
    ([](const crow::request& req, std::string id_text) {
      auto& manager = Manager::get_instance();
      if (!manager.is_admin_request(req))
        return error_response(req, 403, "ADMIN_REQUIRED", "administrator permission is required");
      {
        const auto view = manager.acquire_read();
        if (!view) return error_response(req, 503, "RELOAD_IN_PROGRESS", "viewer graph is not available", "root");
      }
      const auto id = parse_id(id_text);
      if (!id) return error_response(req, 400, "INVALID_ID", "entry id is invalid");
      const auto json = crow::json::load(req.body);
      if (!json || json.t() != crow::json::type::Object)
        return error_response(req, 400, "BAD_REQUEST", "metadata request is invalid");
      // rvalue::s()は型が異なる場合に例外を投げる（既定ハンドラ経由で500になる）ため、
      // 参照前に必ず文字列型を検証する。legacyキー（AD / data）も同じ検証を通す。
      const auto read_string = [](const crow::json::rvalue& body,
                                  std::initializer_list<const char*> keys) -> std::optional<std::string> {
        for (const char* key : keys) {
          if (!body.has(key)) continue;
          const auto& value = body[key];
          if (value.t() != crow::json::type::String) return std::nullopt;
          return std::string(value.s());
        }
        return std::nullopt;
      };
      std::optional<std::string> operation = read_string(json, { "operation", "AD" });
      if (!operation && (json.has("operation") || json.has("AD")))
        return error_response(req, 400, "BAD_REQUEST", "operation must be a string");
      std::optional<std::string> tag = read_string(json, { "tag", "data" });
      if (!tag && (json.has("tag") || json.has("data")))
        return error_response(req, 400, "BAD_REQUEST", "tag must be a string");
      if (operation && *operation == "delete") operation = "remove";
      if (!operation || (*operation != "add" && *operation != "remove") || !tag || tag->empty())
        return error_response(req, 400, "BAD_REQUEST", "operation and tag are required");
      TagTransaction transaction;
      transaction.target_id = *id;
      transaction.add = *operation == "add";
      transaction.tag = std::move(*tag);
      auto future = manager.enqueue_tag(std::move(transaction));
      // crowのハンドラは同期のためバックグラウンドのタグキューを非同期に待てない。
      // workerスレッドの無限保持を避けるため、待ちに上限を設けてタイムアウトは503にする。
      if (future.wait_for(std::chrono::seconds(10)) != std::future_status::ready)
        return error_response(req, 503, "TAG_QUEUE_TIMEOUT", "tag update is taking too long", "parent");
      const auto result = future.get();
      if (!result.success) return error_response(req, 409, result.code, "tag update could not be applied", "parent");
      crow::json::wvalue data;
      data["canonical_id"] = std::to_string(result.canonical_id);
      data["tags"] = crow::json::wvalue::list(result.tags.begin(), result.tags.end());
      return crow::response(envelope(req, std::move(data)));
    });
}

} // namespace VIEWER::api
