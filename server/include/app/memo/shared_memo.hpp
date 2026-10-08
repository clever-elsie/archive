#pragma once
#include "data_structure.hpp"
#include "helper.hpp"

namespace MEMO{ // 共用メモ関連のAPIエンドポイント
using namespace std;
crow::json::wvalue format_for_response(
    const SharedMemoData& memo,
    bool can_edit = true);
crow::response shared_memo_fetch_all(const crow::request &req);
crow::response shared_memo_create(const crow::request &req);
crow::response shared_memo_update(const crow::request &req);
crow::response shared_memo_delete(const crow::request &req);
crow::response shared_memo_get(const crow::request &req);
crow::response shared_memo_approval_count(const crow::request &req);
crow::response shared_memo_approval_list(const crow::request &req);
crow::response shared_memo_approval_decide(const crow::request &req, bool approve);
crow::response shared_memo_user_requests(const crow::request &req);
crow::response shared_memo_acknowledge_request(const crow::request &req);
} // namespace MEMO
