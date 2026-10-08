#include <app/retrieve.hpp>

#include <cctype>
#include <memory>
#include <string_view>
#include <utility>
#include <vector>

namespace RETRIEVE {
using namespace std;

class Parser final {
  enum class TokenKind {
    term,
    and_,
    or_,
    not_,
    left_paren,
    right_paren,
    none,
    invalid
  };

  enum class Operator {
    left_paren,
    not_,
    and_,
    or_
  };

  struct Token {
    TokenKind kind = TokenKind::invalid;
    string value;
  };

public:
  unique_ptr<QueryAST> parse_query(string_view input) {
    next(input);
    QueryAST query;
    vector<Operator> operators;
    bool expect_operand = true;

    const auto reduce_top = [&]() -> bool {
      if (operators.empty() || operators.back() == Operator::left_paren)
        return false;
      const Operator op = operators.back();
      operators.pop_back();
      QueryInstruction instruction;
      switch (op) {
        case Operator::not_: instruction.kind = QueryInstruction::Kind::not_; break;
        case Operator::and_: instruction.kind = QueryInstruction::Kind::and_; break;
        case Operator::or_: instruction.kind = QueryInstruction::Kind::or_; break;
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

    while (current_.kind != TokenKind::none) {
      if (current_.kind == TokenKind::invalid)
        return nullptr;

      if (!expect_operand && starts_operand(current_.kind)) {
        if (!push_binary(Operator::and_)) return nullptr;
        expect_operand = true;
      }

      switch (current_.kind) {
        case TokenKind::term: {
          if (!expect_operand) return nullptr;
          QueryInstruction instruction;
          instruction.kind = QueryInstruction::Kind::term;
          instruction.value = std::move(current_.value);
          query.program.push_back(std::move(instruction));
          expect_operand = false;
          if (!reduce_unary()) return nullptr;
          next(input);
          break;
        }
        case TokenKind::not_:
          if (!expect_operand) return nullptr;
          operators.push_back(Operator::not_);
          next(input);
          break;
        case TokenKind::left_paren:
          if (!expect_operand) return nullptr;
          operators.push_back(Operator::left_paren);
          next(input);
          break;
        case TokenKind::right_paren: {
          if (expect_operand) return nullptr;
          bool found_left_paren = false;
          while (!operators.empty()) {
            if (operators.back() == Operator::left_paren) {
              operators.pop_back();
              found_left_paren = true;
              break;
            }
            if (!reduce_top()) return nullptr;
          }
          if (!found_left_paren) return nullptr;
          expect_operand = false;
          if (!reduce_unary()) return nullptr;
          next(input);
          break;
        }
        case TokenKind::and_:
          if (expect_operand || !push_binary(Operator::and_))
            return nullptr;
          expect_operand = true;
          next(input);
          break;
        case TokenKind::or_:
          if (expect_operand || !push_binary(Operator::or_))
            return nullptr;
          expect_operand = true;
          next(input);
          break;
        case TokenKind::none:
        case TokenKind::invalid:
          return nullptr;
      }
    }

    if (expect_operand || query.program.empty())
      return nullptr;
    while (!operators.empty()) {
      if (operators.back() == Operator::left_paren || !reduce_top())
        return nullptr;
    }
    return make_unique<QueryAST>(std::move(query));
  }

private:
  static bool starts_operand(TokenKind kind) {
    return kind == TokenKind::term || kind == TokenKind::not_ ||
           kind == TokenKind::left_paren;
  }

  static void skip_whitespace(string_view& input) {
    while (!input.empty() &&
           isspace(static_cast<unsigned char>(input.front()))) {
      input.remove_prefix(1);
    }
  }

  Token read_token(string_view& input) {
    skip_whitespace(input);
    if (input.empty()) return {TokenKind::none, {}};

    switch (input.front()) {
      case '!':
        input.remove_prefix(1);
        return {TokenKind::not_, {}};
      case '"': {
        input.remove_prefix(1);
        string value;
        bool escaped = false;
        bool closed = false;
        while (!input.empty()) {
          const char character = input.front();
          input.remove_prefix(1);
          if (escaped) {
            if (character != '"' && character != '\\') value.push_back('\\');
            value.push_back(character);
            escaped = false;
          } else if (character == '\\') {
            escaped = true;
          } else if (character == '"') {
            closed = true;
            break;
          } else {
            value.push_back(character);
          }
        }
        if (escaped) value.push_back('\\');
        if (!closed) return {TokenKind::invalid, {}};
        return {TokenKind::term, std::move(value)};
      }
      case '&':
        input.remove_prefix(1);
        if (!input.empty() && input.front() == '&') input.remove_prefix(1);
        return {TokenKind::and_, {}};
      case '(':
        input.remove_prefix(1);
        return {TokenKind::left_paren, {}};
      case ')':
        input.remove_prefix(1);
        return {TokenKind::right_paren, {}};
      case '|':
        input.remove_prefix(1);
        if (!input.empty() && input.front() == '|') input.remove_prefix(1);
        return {TokenKind::or_, {}};
      default:
        break;
    }

    size_t length = 0;
    while (length < input.size()) {
      const unsigned char character = static_cast<unsigned char>(input[length]);
      if (isspace(character) || character == '!' || character == '(' ||
          character == ')' || character == '&' || character == '|')
        break;
      ++length;
    }
    if (length == 0) return {TokenKind::invalid, {}};
    string value(input.substr(0, length));
    input.remove_prefix(length);
    if (value == "AND" || value == "and") return {TokenKind::and_, {}};
    if (value == "OR" || value == "or") return {TokenKind::or_, {}};
    if (value == "NOT" || value == "not") return {TokenKind::not_, {}};
    return {TokenKind::term, std::move(value)};
  }

  void next(string_view& input) {
    current_ = read_token(input);
  }

  Token current_;
};

std::unique_ptr<QueryAST> parse_query(const string& input) {
  Parser parser;
  return parser.parse_query(input);
}

} // namespace RETRIEVE
