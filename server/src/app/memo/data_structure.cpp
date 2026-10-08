#include <app/memo/data_structure.hpp>
#include <app/memo/helper.hpp>

#include <chrono>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <limits>

#include <manager/config.hpp>

namespace MEMO {

namespace {

std::uint64_t memo_content_size(const std::string& title, const std::string& body) {
  constexpr auto maximum = std::numeric_limits<std::uint64_t>::max();
  const auto title_size = static_cast<std::uint64_t>(title.size());
  const auto body_size = static_cast<std::uint64_t>(body.size());
  if (body_size > maximum - title_size) return maximum;
  return title_size + body_size;
}

std::uint64_t add_saturated(std::uint64_t left, std::uint64_t right) {
  constexpr auto maximum = std::numeric_limits<std::uint64_t>::max();
  return right > maximum - left ? maximum : left + right;
}

std::uint64_t shared_memo_usage_locked(const std::string& author) {
  std::uint64_t total = 0;
  for (const auto& [id, memo] : shared_memos) {
    if (memo.author == author)
      total = add_saturated(total, memo_content_size(memo.title, memo.body));
  }
  return total;
}

bool apply_shared_memo_change_locked(SharedMemoApprovalRequest& request) {
  switch (request.kind) {
    case SharedMemoChangeKind::create: {
      const std::string id = std::to_string(
          shared_memo_next_id.fetch_add(1, std::memory_order_relaxed));
      const std::string timestamp = get_current_timestamp();
      shared_memos[id] = SharedMemoData{
          id, request.title, request.body, timestamp, timestamp,
          request.author, false};
      request.result_memo_id = id;
      return true;
    }
    case SharedMemoChangeKind::update: {
      const auto memo = shared_memos.find(request.memo_id);
      if (memo == shared_memos.end() || memo->second.author_is_admin)
        return false;
      memo->second.title = request.title;
      memo->second.body = request.body;
      memo->second.updated_at = get_current_timestamp();
      request.result_memo_id = request.memo_id;
      return true;
    }
    case SharedMemoChangeKind::remove: {
      const auto memo = shared_memos.find(request.memo_id);
      if (memo == shared_memos.end() || memo->second.author_is_admin)
        return false;
      shared_memos.erase(memo);
      request.result_memo_id = request.memo_id;
      return true;
    }
  }
  return false;
}

} // namespace

MemoData MemoData::load(const std::string& file_path) {
  MemoData memo;
  std::error_code ec;
  const auto status = std::filesystem::symlink_status(file_path, ec);
  if (ec || status.type() == std::filesystem::file_type::symlink ||
      status.type() != std::filesystem::file_type::regular)
    return memo;

  std::ifstream input(file_path, std::ios::binary);
  if (!input)
    return memo;
  const std::string serialized{
      std::istreambuf_iterator<char>(input),
      std::istreambuf_iterator<char>()};
  const auto json = crow::json::load(serialized);
  if (!json)
    return memo;

  memo.path = file_path;
  if (json.has("tag") && json["tag"].t() == crow::json::type::List) {
    for (const auto& item : json["tag"]) {
      if (item.t() != crow::json::type::String)
        return MemoData();
      memo.tag.insert(item.s());
    }
  }
  if (json.has("data") && json["data"].t() == crow::json::type::String)
    memo.data = json["data"].s();
  if (json.has("format") && json["format"].t() == crow::json::type::String)
    memo.format = json["format"].s();
  if (!is_valid_format(memo.format))
    memo.format = "txt";
  if (json.has("created_at") &&
      json["created_at"].t() == crow::json::type::String)
    memo.created_at = json["created_at"].s();
  if (json.has("updated_at") &&
      json["updated_at"].t() == crow::json::type::String)
    memo.updated_at = json["updated_at"].s();
  memo.valid = true;
  return memo;
}

bool MemoData::save(const std::string& file_path) {
  if (!is_valid_format(format))
    return false;

  crow::json::wvalue json;
  json["tag"] = crow::json::wvalue::list(tag.begin(), tag.end());
  json["data"] = data;
  json["format"] = format;
  json["created_at"] = created_at;
  json["updated_at"] = updated_at;
  const std::string serialized = json.dump();

  const std::filesystem::path target(file_path);
  const auto parent = target.parent_path().empty()
                          ? std::filesystem::path(".")
                          : target.parent_path();
  const auto suffix =
      std::chrono::steady_clock::now().time_since_epoch().count();
  const auto temporary =
      parent / (target.filename().string() + ".tmp." + std::to_string(suffix));

  bool written = false;
  {
    std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
    if (output) {
      // メモ本文はユーザーごとの私有データなので、既定 umask に依存せず
      // 内容を書く前に所有者のみが読み書きできる権限へ固定する。
      std::error_code permission_ec;
      std::filesystem::permissions(
          temporary,
          std::filesystem::perms::owner_read | std::filesystem::perms::owner_write,
          std::filesystem::perm_options::replace,
          permission_ec);
      if (permission_ec) {
        std::cerr << "Memo: failed to set permissions for '"
                  << temporary.string() << "': " << permission_ec.message()
                  << std::endl;
      } else {
        output.write(
            serialized.data(),
            static_cast<std::streamsize>(serialized.size()));
        output.flush();
        written = static_cast<bool>(output);
      }
    }
  }
  if (!written) {
    std::error_code cleanup_ec;
    std::filesystem::remove(temporary, cleanup_ec);
    return false;
  }

  std::error_code ec;
  std::filesystem::rename(temporary, target, ec);
  if (ec) {
    std::filesystem::remove(temporary, ec);
    return false;
  }
  return true;
}

std::string create_shared_memo(
    const std::string& title,
    const std::string& body,
    const std::string& author,
    bool author_is_admin) {
  std::lock_guard lock(shared_memo_mutex);
  const std::string id =
      std::to_string(shared_memo_next_id.fetch_add(1, std::memory_order_relaxed));
  const std::string timestamp = get_current_timestamp();
  shared_memos[id] = SharedMemoData{
      id, title, body, timestamp, timestamp, author, author_is_admin};
  return id;
}

bool update_shared_memo(
    const std::string& id,
    const std::string& title,
    const std::string& body,
    bool actor_is_admin) {
  std::lock_guard lock(shared_memo_mutex);
  const auto it = shared_memos.find(id);
  if (it == shared_memos.end() ||
      (it->second.author_is_admin && !actor_is_admin))
    return false;
  it->second.title = title;
  it->second.body = body;
  it->second.updated_at = get_current_timestamp();
  return true;
}

bool delete_shared_memo(const std::string& id, bool actor_is_admin) {
  std::lock_guard lock(shared_memo_mutex);
  const auto it = shared_memos.find(id);
  if (it == shared_memos.end() ||
      (it->second.author_is_admin && !actor_is_admin))
    return false;
  shared_memos.erase(it);
  return true;
}

SharedMemoData get_shared_memo(const std::string& id) {
  std::lock_guard lock(shared_memo_mutex);
  const auto it = shared_memos.find(id);
  return it == shared_memos.end() ? SharedMemoData{} : it->second;
}

std::vector<SharedMemoData> get_all_shared_memos() {
  std::lock_guard lock(shared_memo_mutex);
  std::vector<SharedMemoData> result;
  result.reserve(shared_memos.size());
  for (const auto& [id, memo] : shared_memos)
    result.push_back(memo);
  return result;
}

std::optional<SharedMemoApprovalRequest> submit_shared_memo_change(
    SharedMemoChangeKind kind,
    const std::string& client_submission_id,
    const std::string& memo_id,
    const std::string& title,
    const std::string& body,
    const std::string& author) {
  if (client_submission_id.empty() || author.empty())
    return std::nullopt;

  std::lock_guard lock(shared_memo_mutex);
  const auto previous = std::ranges::find_if(
      shared_memo_approval_requests,
      [&](const SharedMemoApprovalRequest& request) {
        return request.client_submission_id == client_submission_id;
      });
  if (previous != shared_memo_approval_requests.end()) {
    if (previous->author != author)
      return std::nullopt;
    return *previous;
  }

  std::string request_title = title;
  std::string request_body = body;
  const SharedMemoData* target_memo = nullptr;
  if (kind != SharedMemoChangeKind::create) {
    const auto memo = shared_memos.find(memo_id);
    if (memo == shared_memos.end() || memo->second.author_is_admin)
      return std::nullopt;
    target_memo = &memo->second;
    if (kind == SharedMemoChangeKind::remove) {
      request_title = memo->second.title;
    }
  }

  const std::string& quota_owner = target_memo ? target_memo->author : author;
  std::uint64_t projected_usage = shared_memo_usage_locked(quota_owner);
  if (target_memo) {
    const auto old_size = memo_content_size(target_memo->title, target_memo->body);
    projected_usage = projected_usage >= old_size ? projected_usage - old_size : 0;
  }
  if (kind != SharedMemoChangeKind::remove)
    projected_usage = add_saturated(
        projected_usage, memo_content_size(request_title, request_body));
  const auto approval_limit =
      CONFIG::params.SHARED_MEMO_AUTO_APPROVAL_LIMIT_BYTES;
  const bool auto_approve = approval_limit > 0 && projected_usage <= approval_limit;

  const std::string request_id = "approval-" + std::to_string(
      shared_memo_approval_next_id.fetch_add(1, std::memory_order_relaxed));
  SharedMemoApprovalRequest request{
      request_id,
      client_submission_id,
      kind,
      auto_approve ? SharedMemoApprovalStatus::approved
                   : SharedMemoApprovalStatus::pending,
      memo_id,
      std::move(request_title),
      std::move(request_body),
      author,
      get_current_timestamp(),
      {},
      !auto_approve};
  if (auto_approve && !apply_shared_memo_change_locked(request))
    return std::nullopt;

  auto stored_request = request;
  if (auto_approve)
    stored_request.body.clear();
  shared_memo_approval_requests.push_back(std::move(stored_request));
  return request;
}

std::vector<SharedMemoApprovalRequest> get_pending_shared_memo_approvals() {
  std::lock_guard lock(shared_memo_mutex);
  std::vector<SharedMemoApprovalRequest> result;
  for (const auto& request : shared_memo_approval_requests) {
    if (request.status == SharedMemoApprovalStatus::pending)
      result.push_back(request);
  }
  return result;
}

std::vector<SharedMemoApprovalRequest> get_shared_memo_requests_for_user(
    const std::string& author) {
  std::lock_guard lock(shared_memo_mutex);
  std::vector<SharedMemoApprovalRequest> result;
  for (const auto& request : shared_memo_approval_requests) {
    if (request.author == author)
      result.push_back(request);
  }
  return result;
}

std::size_t count_pending_shared_memo_approvals() {
  std::lock_guard lock(shared_memo_mutex);
  return static_cast<std::size_t>(std::ranges::count_if(
      shared_memo_approval_requests,
      [](const SharedMemoApprovalRequest& request) {
        return request.status == SharedMemoApprovalStatus::pending;
      }));
}

SharedMemoApprovalResult approve_shared_memo_change(
    const std::string& request_id) {
  std::lock_guard lock(shared_memo_mutex);
  const auto request = std::ranges::find_if(
      shared_memo_approval_requests,
      [&](const SharedMemoApprovalRequest& item) {
        return item.id == request_id;
      });
  if (request == shared_memo_approval_requests.end() ||
      request->status != SharedMemoApprovalStatus::pending)
    return {};

  if (!apply_shared_memo_change_locked(*request))
    return {};

  request->status = SharedMemoApprovalStatus::approved;
  return {*request, true};
}

bool reject_shared_memo_change(const std::string& request_id) {
  std::lock_guard lock(shared_memo_mutex);
  const auto request = std::ranges::find_if(
      shared_memo_approval_requests,
      [&](const SharedMemoApprovalRequest& item) {
        return item.id == request_id;
      });
  if (request == shared_memo_approval_requests.end() ||
      request->status != SharedMemoApprovalStatus::pending)
    return false;
  request->status = SharedMemoApprovalStatus::rejected;
  return true;
}

bool acknowledge_shared_memo_change(
    const std::string& request_id,
    const std::string& author) {
  std::lock_guard lock(shared_memo_mutex);
  const auto request = std::ranges::find_if(
      shared_memo_approval_requests,
      [&](const SharedMemoApprovalRequest& item) {
        return item.id == request_id && item.author == author &&
               item.status != SharedMemoApprovalStatus::pending;
      });
  if (request == shared_memo_approval_requests.end())
    return false;
  shared_memo_approval_requests.erase(request);
  return true;
}

} // namespace MEMO
