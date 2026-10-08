#include <app/memo/shared_memo.hpp>

#include <algorithm>
#include <cctype>
#include <optional>

#include <manager/auth/auth.hpp>

namespace MEMO {

namespace {

crow::response shared_error(
    int status,
    const char* code,
    const std::string& message) {
  crow::json::wvalue body;
  body["success"] = false;
  body["code"] = code;
  body["message"] = message;
  body["error"] = message;
  return crow::response(status, std::move(body));
}

crow::response shared_success(
    const char* code,
    const char* message,
    crow::json::wvalue data) {
  crow::json::wvalue body;
  body["success"] = true;
  body["code"] = code;
  body["message"] = message;
  body["data"] = std::move(data);
  return crow::response(200, std::move(body));
}

crow::response shared_success(const char* code, const char* message) {
  crow::json::wvalue body;
  body["success"] = true;
  body["code"] = code;
  body["message"] = message;
  body["data"] = nullptr;
  return crow::response(200, std::move(body));
}

std::optional<crow::json::rvalue> body_json(const crow::request& req) {
  auto json = crow::json::load(req.body);
  if (!json)
    return std::nullopt;
  // rvalue owns the parser buffer through its move-only ownership state.
  // Copying it into optional leaves fields pointing at freed memory.
  return std::move(json);
}

std::optional<std::string> field(
    const crow::json::rvalue& json,
    const char* name) {
  if (!json.has(name) || json[name].t() != crow::json::type::String)
    return std::nullopt;
  return json[name].s();
}

bool valid_client_submission_id(const std::string& value) {
  return !value.empty() && value.size() <= 80 &&
      std::ranges::all_of(value, [](unsigned char character) {
        return std::isalnum(character) || character == '-' || character == '_';
      });
}

const char* change_kind_name(SharedMemoChangeKind kind) {
  switch (kind) {
    case SharedMemoChangeKind::create: return "create";
    case SharedMemoChangeKind::update: return "update";
    case SharedMemoChangeKind::remove: return "delete";
  }
  return "unknown";
}

const char* approval_status_name(SharedMemoApprovalStatus status) {
  switch (status) {
    case SharedMemoApprovalStatus::pending: return "pending";
    case SharedMemoApprovalStatus::approved: return "approved";
    case SharedMemoApprovalStatus::rejected: return "rejected";
  }
  return "unknown";
}

crow::json::wvalue approval_request_json(
    const SharedMemoApprovalRequest& request,
    bool include_body) {
  crow::json::wvalue result;
  result["request_id"] = request.id;
  result["client_submission_id"] = request.client_submission_id;
  result["action"] = change_kind_name(request.kind);
  result["status"] = approval_status_name(request.status);
  result["memo_id"] = request.memo_id;
  result["title"] = request.title;
  result["author"] = request.author;
  result["submitted_at"] = request.submitted_at;
  result["result_memo_id"] = request.result_memo_id;
  result["approval_required"] = request.approval_required;
  if (include_body)
    result["body"] = request.body;
  return result;
}

crow::response approval_submission_response(
    const SharedMemoApprovalRequest& request) {
  crow::json::wvalue result;
  result["request_id"] = request.id;
  result["client_submission_id"] = request.client_submission_id;
  result["status"] = approval_status_name(request.status);
  result["action"] = change_kind_name(request.kind);
  result["memo_id"] = request.memo_id;
  result["result_memo_id"] = request.result_memo_id;
  result["approval_required"] = request.approval_required;
  result["message"] = request.status == SharedMemoApprovalStatus::pending
      ? "管理者の承認待ちです"
      : request.approval_required ? "申請結果を取得しました"
                                  : "承認不要として保存しました";
  return crow::response(
      request.status == SharedMemoApprovalStatus::pending ? 202 : 200,
      std::move(result));
}

std::optional<AUTH::Principal> principal(const crow::request& req) {
  return AUTH::principal_from_request(req);
}

} // namespace

crow::json::wvalue format_for_response(
    const SharedMemoData& memo,
    bool can_edit) {
  crow::json::wvalue result;
  result["id"] = memo.id;
  result["title"] = memo.title;
  result["body"] = memo.body;
  result["created_at"] = memo.created_at;
  result["updated_at"] = memo.updated_at;
  result["author"] = memo.author;
  result["can_edit"] = can_edit;
  return result;
}

crow::response shared_memo_fetch_all(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  crow::json::wvalue::list result;
  for (const auto& memo : get_all_shared_memos())
    result.emplace_back(format_for_response(
        memo, !memo.author_is_admin || actor->is_admin()));
  return shared_success(
      "SHARED_MEMO_LIST", "共用メモ一覧を取得しました",
      crow::json::wvalue(std::move(result)));
}

crow::response shared_memo_create(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  const auto json = body_json(req);
  if (!json)
    return shared_error(400, "BAD_REQUEST", "リクエストの形式が不正です");
  const auto title = field(*json, "title");
  const auto body = field(*json, "body");
  if (!title || !body || title->empty() || is_whitespace_only(*title))
    return shared_error(400, "INVALID_TITLE", "タイトルは必須です");
  if (!actor->is_admin()) {
    const auto submission_id = field(*json, "client_submission_id");
    if (!submission_id || !valid_client_submission_id(*submission_id))
      return shared_error(400, "CLIENT_SUBMISSION_ID_REQUIRED", "申請IDが不正です");
    const auto request = submit_shared_memo_change(
        SharedMemoChangeKind::create, *submission_id, {}, *title, *body,
        actor->username);
    if (!request)
      return shared_error(409, "APPROVAL_REQUEST_CONFLICT", "申請を登録できませんでした");
    return approval_submission_response(*request);
  }
  const std::string id = create_shared_memo(
      *title, *body, actor->username, actor->is_admin());
  const auto memo = get_shared_memo(id);
  auto result = format_for_response(memo, true);
  result["status"] = "saved";
  return shared_success(
      "SHARED_MEMO_CREATED", "共用メモを作成しました",
      std::move(result));
}

crow::response shared_memo_update(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  const auto json = body_json(req);
  if (!json)
    return shared_error(400, "BAD_REQUEST", "リクエストの形式が不正です");
  const auto id = field(*json, "id");
  const auto title = field(*json, "title");
  const auto body = field(*json, "body");
  const auto submission_id = field(*json, "client_submission_id");
  if (!id || !title || !body || id->empty() || title->empty() ||
      is_whitespace_only(*title))
    return shared_error(400, "BAD_REQUEST", "id、title、bodyは必須です");
  if (actor->is_admin()) {
    if (!update_shared_memo(*id, *title, *body, true))
      return shared_error(404, "SHARED_MEMO_NOT_FOUND", "メモが見つかりません");
    crow::json::wvalue result;
    result["status"] = "saved";
    result["memo_id"] = *id;
    return shared_success("SHARED_MEMO_UPDATED", "共用メモを保存しました", std::move(result));
  }
  if (!submission_id || !valid_client_submission_id(*submission_id))
    return shared_error(400, "CLIENT_SUBMISSION_ID_REQUIRED", "申請IDが不正です");
  const auto request = submit_shared_memo_change(
      SharedMemoChangeKind::update, *submission_id, *id, *title, *body,
      actor->username);
  if (!request)
    return shared_error(404, "SHARED_MEMO_NOT_FOUND", "メモが見つからないか権限がありません");
  return approval_submission_response(*request);
}

crow::response shared_memo_delete(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  const char* id_value = req.url_params.get("id");
  if (!id_value || std::string(id_value).empty())
    return shared_error(400, "ID_REQUIRED", "IDは必須です");
  if (actor->is_admin()) {
    if (!delete_shared_memo(id_value, true))
      return shared_error(404, "SHARED_MEMO_NOT_FOUND", "メモが見つからないか権限がありません");
    return shared_success("SHARED_MEMO_DELETED", "共用メモを削除しました");
  }
  const char* submission_value = req.url_params.get("client_submission_id");
  const std::string submission_id = submission_value ? submission_value : "";
  if (!valid_client_submission_id(submission_id))
    return shared_error(400, "CLIENT_SUBMISSION_ID_REQUIRED", "申請IDが不正です");
  const auto request = submit_shared_memo_change(
      SharedMemoChangeKind::remove, submission_id, id_value, {}, {},
      actor->username);
  if (!request)
    return shared_error(404, "SHARED_MEMO_NOT_FOUND", "メモが見つからないか権限がありません");
  return approval_submission_response(*request);
}

crow::response shared_memo_get(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  const char* id_value = req.url_params.get("id");
  if (!id_value || std::string(id_value).empty())
    return shared_error(400, "ID_REQUIRED", "IDは必須です");
  const auto memo = get_shared_memo(id_value);
  if (memo.id.empty())
    return shared_error(404, "SHARED_MEMO_NOT_FOUND", "メモが見つかりません");
  return shared_success(
      "SHARED_MEMO_FOUND", "共用メモを取得しました",
      format_for_response(memo, !memo.author_is_admin || actor->is_admin()));
}

crow::response shared_memo_approval_count(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  if (!actor->is_admin())
    return shared_error(403, "ADMIN_REQUIRED", "管理者権限が必要です");
  crow::json::wvalue result;
  result["count"] = count_pending_shared_memo_approvals();
  return shared_success(
      "SHARED_MEMO_APPROVAL_COUNT", "承認待ち件数を取得しました",
      std::move(result));
}

crow::response shared_memo_approval_list(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  if (!actor->is_admin())
    return shared_error(403, "ADMIN_REQUIRED", "管理者権限が必要です");
  crow::json::wvalue::list result;
  for (const auto& request : get_pending_shared_memo_approvals())
    result.emplace_back(approval_request_json(request, true));
  return shared_success(
      "SHARED_MEMO_APPROVAL_LIST", "承認待ち一覧を取得しました",
      crow::json::wvalue(std::move(result)));
}

crow::response shared_memo_approval_decide(
    const crow::request& req,
    bool approve) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  if (!actor->is_admin())
    return shared_error(403, "ADMIN_REQUIRED", "管理者権限が必要です");
  const auto json = body_json(req);
  if (!json)
    return shared_error(400, "BAD_REQUEST", "リクエストの形式が不正です");
  const auto request_id = field(*json, "request_id");
  if (!request_id || request_id->empty())
    return shared_error(400, "REQUEST_ID_REQUIRED", "申請IDは必須です");

  if (!approve) {
    if (!reject_shared_memo_change(*request_id))
      return shared_error(404, "APPROVAL_REQUEST_NOT_FOUND", "承認待ち申請が見つかりません");
    return shared_success("SHARED_MEMO_REJECTED", "申請を却下しました");
  }

  const auto result = approve_shared_memo_change(*request_id);
  if (!result.accepted)
    return shared_error(404, "APPROVAL_REQUEST_NOT_FOUND", "申請を適用できませんでした");
  return shared_success(
      "SHARED_MEMO_APPROVED", "申請を承認しました",
      approval_request_json(result.request, false));
}

crow::response shared_memo_user_requests(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  crow::json::wvalue::list result;
  for (const auto& request : get_shared_memo_requests_for_user(actor->username))
    result.emplace_back(approval_request_json(request, false));
  return shared_success(
      "SHARED_MEMO_USER_REQUESTS", "申請状況を取得しました",
      crow::json::wvalue(std::move(result)));
}

crow::response shared_memo_acknowledge_request(const crow::request& req) {
  const auto actor = principal(req);
  if (!actor)
    return shared_error(401, "AUTH_REQUIRED", "認証が必要です");
  const auto json = body_json(req);
  if (!json)
    return shared_error(400, "BAD_REQUEST", "リクエストの形式が不正です");
  const auto request_id = field(*json, "request_id");
  if (!request_id || request_id->empty())
    return shared_error(400, "REQUEST_ID_REQUIRED", "申請IDは必須です");
  if (!acknowledge_shared_memo_change(*request_id, actor->username))
    return shared_error(404, "APPROVAL_REQUEST_NOT_FOUND", "申請が見つかりません");
  return shared_success(
      "SHARED_MEMO_REQUEST_ACKNOWLEDGED", "申請結果を確認しました");
}

} // namespace MEMO
