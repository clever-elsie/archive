#include <app/memo/routes.hpp>

#include <iostream>

#include <app/memo/helper.hpp>

namespace MEMO{

void setup(App& app){
	namespace fs = std::filesystem;
	std::error_code ec;
	const auto configured_root = fs::current_path() / "memo";
	// 状態ディレクトリが空の状態でサービスを開始した場合（systemdのStateDirectoryなど）
	// メモ領域が「利用不可」で無効化されないように、無い場合は作成する。
	fs::create_directories(configured_root, ec);
	if (ec)
		std::cerr << "Failed to create memo directory: " << configured_root
		          << " (" << ec.message() << ")" << std::endl;
	const auto root = fs::weakly_canonical(configured_root, ec);
	if (ec || !fs::is_directory(root, ec)) {
		MEMO::memo_base_path.clear();
		std::cerr << "Memo directory is unavailable: " << configured_root << std::endl;
	} else {
		MEMO::memo_base_path = root.string() + fs::path::preferred_separator;
		// メモは私有データなので、既定のumaskに依存させない。
		// 以前0755で作られた領域も起動時に締め直すため、古い環境でも残らない。
		if (!MEMO::make_private_directory(root))
			std::cerr << "Failed to set memo directory permissions: " << root << std::endl;
	}

  CROW_ROUTE(app,"/req/memo/all")
    .methods(crow::HTTPMethod::GET)
      (MEMO::memo_fetch_all);
  CROW_ROUTE(app,"/req/memo/search")
    .methods(crow::HTTPMethod::GET)
      (MEMO::memo_search);
  CROW_ROUTE(app,"/req/memo/create")
    .methods(crow::HTTPMethod::POST)
      (MEMO::memo_create_new);
  CROW_ROUTE(app,"/req/memo/create_with_title")
    .methods(crow::HTTPMethod::POST)
      (MEMO::memo_create_with_title);
  CROW_ROUTE(app,"/req/memo/check_title")
    .methods(crow::HTTPMethod::GET)
      (MEMO::memo_check_title);
  CROW_ROUTE(app,"/req/memo/renew")
    .methods(crow::HTTPMethod::PUT)
      (MEMO::memo_renew);
  CROW_ROUTE(app,"/req/memo/now")
    .methods(crow::HTTPMethod::GET)
      (MEMO::memo_now);
  CROW_ROUTE(app,"/req/memo/remove")
    .methods(crow::HTTPMethod::DELETE)
      (MEMO::memo_rm);
  CROW_ROUTE(app,"/req/memo/rename")
    .methods(crow::HTTPMethod::PATCH)
      (MEMO::memo_rename);
  CROW_ROUTE(app,"/req/memo/update_tags")
    .methods(crow::HTTPMethod::PATCH)
      (MEMO::memo_update_tags);
  CROW_ROUTE(app,"/req/memo/formats")
    .methods(crow::HTTPMethod::GET)
      (MEMO::memo_get_formats);
  
  // 共用メモ関連のルート
  CROW_ROUTE(app,"/req/shared-memo/all")
    .methods(crow::HTTPMethod::GET)
      (MEMO::shared_memo_fetch_all);
  CROW_ROUTE(app,"/req/shared-memo/create")
    .methods(crow::HTTPMethod::POST)
      (MEMO::shared_memo_create);
  CROW_ROUTE(app,"/req/shared-memo/update")
    .methods(crow::HTTPMethod::PUT)
      (MEMO::shared_memo_update);
  CROW_ROUTE(app,"/req/shared-memo/delete")
    .methods(crow::HTTPMethod::DELETE)
      (MEMO::shared_memo_delete);
  CROW_ROUTE(app,"/req/shared-memo/get")
    .methods(crow::HTTPMethod::GET)
      (MEMO::shared_memo_get);
  CROW_ROUTE(app,"/req/shared-memo/approvals/count")
    .methods(crow::HTTPMethod::GET)
      (MEMO::shared_memo_approval_count);
  CROW_ROUTE(app,"/req/shared-memo/approvals")
    .methods(crow::HTTPMethod::GET)
      (MEMO::shared_memo_approval_list);
  CROW_ROUTE(app,"/req/shared-memo/approvals/approve")
    .methods(crow::HTTPMethod::POST)
      ([](const crow::request& req) {
        return MEMO::shared_memo_approval_decide(req, true);
      });
  CROW_ROUTE(app,"/req/shared-memo/approvals/reject")
    .methods(crow::HTTPMethod::POST)
      ([](const crow::request& req) {
        return MEMO::shared_memo_approval_decide(req, false);
      });
  CROW_ROUTE(app,"/req/shared-memo/requests/mine")
    .methods(crow::HTTPMethod::GET)
      (MEMO::shared_memo_user_requests);
  CROW_ROUTE(app,"/req/shared-memo/requests/ack")
    .methods(crow::HTTPMethod::POST)
      (MEMO::shared_memo_acknowledge_request);
}

} // namespace MEMO
