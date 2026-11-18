#include <app/viewer/api/query.hpp>

#include <algorithm>
#include <cctype>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <app/viewer/api/entry_json.hpp>
#include <app/viewer/ordering.hpp>

namespace VIEWER::api {

namespace {

std::string lower_copy(std::string_view value) {
  std::string result;
  result.reserve(value.size());
  for (const auto character : value)
    result.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(character))));
  return result;
}

bool equals_ascii_case_insensitive(std::string_view left, std::string_view right) {
  if (left.size() != right.size()) return false;
  for (std::size_t i = 0; i < left.size(); ++i) {
    const auto lhs = static_cast<unsigned char>(left[i]);
    const auto rhs = static_cast<unsigned char>(right[i]);
    if (std::tolower(lhs) != std::tolower(rhs)) return false;
  }
  return true;
}

enum class SearchTokenKind : std::uint8_t {
  end,
  term,
  and_,
  or_,
  not_,
  left_paren,
  right_paren,
  invalid
};

struct SearchToken {
  SearchTokenKind kind = SearchTokenKind::invalid;
  SearchField field = SearchField::any;
  std::string value;
};

class SearchParser final {
public:
  explicit SearchParser(std::string_view input) : input_(input) {}

  std::optional<SearchQuery> parse() {
    next();
    SearchQuery query;
    std::vector<Operator> operators;
    bool expect_operand = true;

    const auto reduce_top = [&]() -> bool {
      if (operators.empty() || operators.back() == Operator::left_paren)
        return false;
      const Operator op = operators.back();
      operators.pop_back();
      SearchInstruction instruction;
      switch (op) {
        case Operator::not_: instruction.kind = SearchInstruction::Kind::not_; break;
        case Operator::and_: instruction.kind = SearchInstruction::Kind::and_; break;
        case Operator::or_: instruction.kind = SearchInstruction::Kind::or_; break;
        case Operator::left_paren: return false;
      }
      query.program.push_back(std::move(instruction));
      return true;
    };

    const auto precedence = [](Operator op) {
      switch (op) {
        case Operator::not_: return 3;
        case Operator::and_: return 2;
        case Operator::or_: return 1;
        case Operator::left_paren: return 0;
      }
      return 0;
    };

    const auto push_binary = [&](Operator incoming) {
      while (!operators.empty() &&
             operators.back() != Operator::left_paren &&
             precedence(operators.back()) >= precedence(incoming)) {
        if (!reduce_top()) return false;
      }
      operators.push_back(incoming);
      return true;
    };

    const auto reduce_unary = [&]() {
      while (!operators.empty() && operators.back() == Operator::not_) {
        if (!reduce_top()) return false;
      }
      return true;
    };

    while (current_.kind != SearchTokenKind::end) {
      if (current_.kind == SearchTokenKind::invalid)
        return std::nullopt;

      if (!expect_operand && starts_unary(current_.kind)) {
        if (!push_binary(Operator::and_)) return std::nullopt;
        expect_operand = true;
      }

      switch (current_.kind) {
        case SearchTokenKind::term: {
          if (!expect_operand) return std::nullopt;
          SearchInstruction instruction;
          instruction.kind = SearchInstruction::Kind::term;
          instruction.field = current_.field;
          instruction.value = std::move(current_.value);
          query.program.push_back(std::move(instruction));
          expect_operand = false;
          if (!reduce_unary()) return std::nullopt;
          next();
          break;
        }
        case SearchTokenKind::not_:
          if (!expect_operand) return std::nullopt;
          operators.push_back(Operator::not_);
          next();
          break;
        case SearchTokenKind::left_paren:
          if (!expect_operand) return std::nullopt;
          operators.push_back(Operator::left_paren);
          next();
          break;
        case SearchTokenKind::right_paren: {
          if (expect_operand) return std::nullopt;
          bool found_left_paren = false;
          while (!operators.empty()) {
            if (operators.back() == Operator::left_paren) {
              operators.pop_back();
              found_left_paren = true;
              break;
            }
            if (!reduce_top()) return std::nullopt;
          }
          if (!found_left_paren) return std::nullopt;
          expect_operand = false;
          if (!reduce_unary()) return std::nullopt;
          next();
          break;
        }
        case SearchTokenKind::and_:
          if (expect_operand || !push_binary(Operator::and_))
            return std::nullopt;
          expect_operand = true;
          next();
          break;
        case SearchTokenKind::or_:
          if (expect_operand || !push_binary(Operator::or_))
            return std::nullopt;
          expect_operand = true;
          next();
          break;
        case SearchTokenKind::end:
        case SearchTokenKind::invalid:
          return std::nullopt;
      }
    }

    if (expect_operand || query.program.empty())
      return std::nullopt;
    while (!operators.empty()) {
      if (operators.back() == Operator::left_paren || !reduce_top())
        return std::nullopt;
    }
    return query;
  }

private:
  enum class Operator : std::uint8_t {
    left_paren,
    not_,
    and_,
    or_
  };

  static bool starts_unary(SearchTokenKind kind) {
    return kind == SearchTokenKind::term || kind == SearchTokenKind::not_ ||
           kind == SearchTokenKind::left_paren;
  }

  void skip_whitespace() {
    while (position_ < input_.size() &&
           std::isspace(static_cast<unsigned char>(input_[position_]))) {
      ++position_;
    }
  }

  std::optional<std::string> read_quoted() {
    if (position_ >= input_.size() || input_[position_] != '"') return std::nullopt;
    ++position_;
    std::string value;
    bool escaped = false;
    while (position_ < input_.size()) {
      const char character = input_[position_++];
      if (escaped) {
        if (character != '"' && character != '\\') value.push_back('\\');
        value.push_back(character);
        escaped = false;
      } else if (character == '\\') {
        escaped = true;
      } else if (character == '"') {
        return value;
      } else {
        value.push_back(character);
      }
    }
    return std::nullopt;
  }

  SearchToken word_token(std::string value) {
    if (value.empty()) return {SearchTokenKind::invalid, SearchField::any, {}};

    SearchField field = SearchField::any;
    std::string_view suffix(value);
    if (suffix.size() > 4 && equals_ascii_case_insensitive(suffix.substr(0, 4), "tag:")) {
      field = SearchField::tag;
      suffix.remove_prefix(4);
    } else if (suffix.size() > 5 &&
               equals_ascii_case_insensitive(suffix.substr(0, 5), "path:")) {
      field = SearchField::path;
      suffix.remove_prefix(5);
    } else if (equals_ascii_case_insensitive(suffix, "tag:") ||
               equals_ascii_case_insensitive(suffix, "path:")) {
      return {SearchTokenKind::invalid, SearchField::any, {}};
    } else if (equals_ascii_case_insensitive(value, "AND")) {
      return {SearchTokenKind::and_, SearchField::any, {}};
    } else if (equals_ascii_case_insensitive(value, "OR")) {
      return {SearchTokenKind::or_, SearchField::any, {}};
    } else if (equals_ascii_case_insensitive(value, "NOT")) {
      return {SearchTokenKind::not_, SearchField::any, {}};
    }
    if (suffix.empty()) return {SearchTokenKind::invalid, SearchField::any, {}};
    return {SearchTokenKind::term, field, std::string(suffix)};
  }

  SearchToken read_token() {
    skip_whitespace();
    if (position_ >= input_.size()) return {SearchTokenKind::end, SearchField::any, {}};

    switch (input_[position_]) {
      case '!':
        ++position_;
        return {SearchTokenKind::not_, SearchField::any, {}};
      case '(':
        ++position_;
        return {SearchTokenKind::left_paren, SearchField::any, {}};
      case ')':
        ++position_;
        return {SearchTokenKind::right_paren, SearchField::any, {}};
      case '&':
        ++position_;
        if (position_ < input_.size() && input_[position_] == '&') ++position_;
        return {SearchTokenKind::and_, SearchField::any, {}};
      case '|':
        ++position_;
        if (position_ < input_.size() && input_[position_] == '|') ++position_;
        return {SearchTokenKind::or_, SearchField::any, {}};
      case '"': {
        const auto value = read_quoted();
        if (!value || value->empty()) return {SearchTokenKind::invalid, SearchField::any, {}};
        return {SearchTokenKind::term, SearchField::any, *value};
      }
      default:
        break;
    }

    const auto start = position_;
    while (position_ < input_.size()) {
      const char character = input_[position_];
      if (std::isspace(static_cast<unsigned char>(character)) || character == '!' ||
          character == '(' || character == ')' || character == '&' || character == '|' ||
          character == '"') {
        break;
      }
      ++position_;
    }
    const std::string raw(input_.substr(start, position_ - start));
    if (equals_ascii_case_insensitive(raw, "tag:") ||
        equals_ascii_case_insensitive(raw, "path:")) {
      if (position_ >= input_.size() || input_[position_] != '"')
        return {SearchTokenKind::invalid, SearchField::any, {}};
      const auto value = read_quoted();
      if (!value || value->empty()) return {SearchTokenKind::invalid, SearchField::any, {}};
      const auto field = equals_ascii_case_insensitive(raw, "tag:")
                           ? SearchField::tag : SearchField::path;
      return {SearchTokenKind::term, field, *value};
    }
    return word_token(raw);
  }

  void next() { current_ = read_token(); }

  std::string_view input_;
  std::size_t position_ = 0;
  SearchToken current_;
};

bool term_matches(const GraphState& state, const NodeRecord& node,
                  const SearchInstruction& expression) {
  const auto query = lower_copy(expression.value);
  if (query.empty()) return false;
  const auto partial_match = [&](std::string_view candidate) {
    return lower_copy(candidate).find(query) != std::string::npos;
  };
  const auto found = state.tags.find(node.id);
  const auto tag_match = [&] {
    if (found == state.tags.end()) return false;
    return std::ranges::any_of(found->second, partial_match);
  };
  if (expression.field == SearchField::tag) return tag_match();
  if (expression.field == SearchField::path)
    return partial_match(state.text(node.relative_path));
  return partial_match(state.text(node.name)) ||
         partial_match(state.text(node.relative_path)) || tag_match();
}

int group_rank(const NodeRecord& node) {
  if (node.kind == NodeKind::collection || node.kind == NodeKind::work) return 0;
  switch (node.media_type) {
    case MediaType::image: return 1;
    case MediaType::video: return 2;
    case MediaType::audio: return 3;
    case MediaType::text: return 4;
    case MediaType::document: return 5;
    default: return 6;
  }
}

bool grouped_sort(const crow::request& req) {
  const auto* grouping = req.url_params.get("grouping");
  return grouping && (std::string_view(grouping) == "media_type" || std::string_view(grouping) == "grouped");
}

std::string_view filter_value(const crow::request& req) {
  const auto* value = req.url_params.get("filter");
  return value ? std::string_view(value) : std::string_view{};
}

} // namespace

bool query_flag(const crow::request& req, const char* name) {
  const auto* value = req.url_params.get(name);
  if (!value) return false;
  const std::string_view text(value);
  return text == "1" || text == "true" || text == "yes";
}

std::size_t query_size(const crow::request& req, const char* name, std::size_t fallback, std::size_t maximum) {
  const auto* value = req.url_params.get(name);
  if (!value) return fallback;
  try {
    const auto parsed = std::stoull(value);
    return std::min<std::size_t>(parsed, maximum);
  } catch (...) {
    return fallback;
  }
}

std::size_t media_cache_index(std::string_view filter) {
  if (filter == "image" || filter == "images") return 1;
  if (filter == "video" || filter == "movies") return 2;
  if (filter == "audio" || filter == "musics") return 3;
  if (filter == "text" || filter == "texts") return 4;
  if (filter == "document" || filter == "pdfs") return 5;
  return 0;
}

void sort_nodes(const GraphState& state, std::vector<NodeRef>& refs, const crow::request& req) {
  const auto* key = req.url_params.get("sort_key");
  const auto* direction = req.url_params.get("direction");
  const bool updated = key && std::string_view(key) == "updated_at";
  const bool descending = direction && std::string_view(direction) == "desc";
  const bool by_media_type = grouped_sort(req);
  std::ranges::sort(refs, [&](NodeRef a, NodeRef b) {
    const auto* na = state.get(a);
    const auto* nb = state.get(b);
    if (!na || !nb) return a < b;
    if (by_media_type && group_rank(*na) != group_rank(*nb)) {
      return group_rank(*na) < group_rank(*nb);
    }
    if (updated && na->updated_at != nb->updated_at)
      return descending ? na->updated_at > nb->updated_at : na->updated_at < nb->updated_at;
    const auto name_comparison = ordering::compare_path(state.text(na->name), state.text(nb->name));
    if (name_comparison != 0) return descending ? name_comparison > 0 : name_comparison < 0;
    const auto path_comparison = ordering::compare_path(state.text(na->relative_path), state.text(nb->relative_path));
    if (path_comparison != 0) return descending ? path_comparison > 0 : path_comparison < 0;
    return descending ? na->id > nb->id : na->id < nb->id;
  });
}

crow::json::wvalue page_json(const Manager& manager, const ReadView& view,
                             std::vector<NodeRef> refs, const crow::request& req, bool administrator,
                             bool sort, std::optional<std::size_t> forced_limit) {
  const auto filter = filter_value(req);
  if (!filter.empty() && filter != "all") {
    std::erase_if(refs, [&](NodeRef ref) { return !matches_filter(view.state(), ref, filter); });
  }
  if (sort) sort_nodes(view.state(), refs, req);
  const auto page = query_size(req, "page", 0, 1'000'000);
  const auto limit = forced_limit.value_or(query_size(req, "limit", 50, 500));
  const auto begin = std::min(page * limit, refs.size());
  const auto end = std::min(begin + limit, refs.size());
  crow::json::wvalue::list items;
  for (std::size_t i = begin; i < end; ++i)
    items.emplace_back(node_json(manager, view.state(), refs[i], administrator));
  crow::json::wvalue result;
  result["items"] = std::move(items);
  result["page"] = page;
  result["limit"] = limit;
  result["has_next"] = end < refs.size();
  result["total"] = refs.size();
  if (const auto* grouping = req.url_params.get("grouping")) result["grouping"] = std::string(grouping);
  return result;
}

std::optional<SearchQuery> parse_search_query(std::string_view query) {
  return SearchParser(query).parse();
}

bool matches_query(const GraphState& state, const NodeRecord& node, const SearchQuery& query) {
  std::vector<bool> values;
  values.reserve(query.program.size());
  for (const auto& instruction : query.program) {
    switch (instruction.kind) {
      case SearchInstruction::Kind::term:
        values.push_back(term_matches(state, node, instruction));
        break;
      case SearchInstruction::Kind::not_:
        if (values.empty()) return false;
        values.back() = !values.back();
        break;
      case SearchInstruction::Kind::and_:
      case SearchInstruction::Kind::or_: {
        if (values.size() < 2) return false;
        const bool right = values.back();
        values.pop_back();
        const bool left = values.back();
        values.back() = instruction.kind == SearchInstruction::Kind::and_
            ? left && right
            : left || right;
        break;
      }
    }
  }
  return values.size() == 1 && values.front();
}

bool contains_query(const GraphState& state, const NodeRecord& node, std::string_view query) {
  const auto parsed = parse_search_query(query);
  return parsed && matches_query(state, node, *parsed);
}

bool matches_filter(const GraphState& state, NodeRef ref, std::string_view filter) {
  const auto* node = state.get(ref);
  if (!node) return false;
  // symlink由来のedgeは自身の属性を持たないため、参照先Entryで判定する。
  // 参照先は正規パスなので連鎖は起こらないが、安全のため段数は数える。
  for (int hops = 0; node->kind == NodeKind::edge && hops < 8; ++hops) {
    const auto target = node->alias_of != 0 ? state.index.find(node->alias_of) : state.index.end();
    if (target == state.index.end() || target->second.node == invalid_node) return false;
    node = state.get(target->second.node);
    if (!node) return false;
  }
  if (filter.empty() || filter == "all") return true;
  if (filter == "images") filter = "image";
  else if (filter == "movies") filter = "video";
  else if (filter == "musics") filter = "audio";
  else if (filter == "texts") filter = "text";
  else if (filter == "pdfs") filter = "document";
  if (filter == "collection" || filter == "directory") return node->kind == NodeKind::collection;
  if (filter == "work") return node->kind == NodeKind::work;
  const auto matches_type = [&](MediaType type) {
    return filter == media_type_name(type);
  };
  for (const auto type : {MediaType::image, MediaType::video, MediaType::audio,
                          MediaType::text, MediaType::document}) {
    if (!matches_type(type)) continue;
    if (node->kind == NodeKind::work || node->kind == NodeKind::collection)
      return (node->media_mask & media_type_bit(type)) != 0;
    return node->media_type == type;
  }
  return false;
}

} // namespace VIEWER::api
