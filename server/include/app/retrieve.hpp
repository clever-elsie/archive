#pragma once
#include <string>
#include <memory>
#include <vector>

namespace RETRIEVE{
using namespace std;

struct Retrieval{
	virtual bool match(const string&s) const = 0;
};

struct QueryInstruction {
	enum class Kind { term, and_, or_, not_ };
	Kind kind = Kind::term;
	string value;
};

struct QueryAST {
	vector<QueryInstruction> program;

	bool evaluate(const Retrieval& target) const {
		vector<bool> values;
		values.reserve(program.size());
		for (const auto& instruction : program) {
			switch (instruction.kind) {
				case QueryInstruction::Kind::term:
					values.push_back(target.match(instruction.value));
					break;
				case QueryInstruction::Kind::not_:
					if (values.empty()) return false;
					values.back() = !values.back();
					break;
				case QueryInstruction::Kind::and_:
				case QueryInstruction::Kind::or_: {
					if (values.size() < 2) return false;
					const bool right = values.back();
					values.pop_back();
					const bool left = values.back();
					values.back() = instruction.kind == QueryInstruction::Kind::and_
						? left && right : left || right;
					break;
				}
			}
		}
		return values.size() == 1 && values.front();
	}

	vector<string> to_string(size_t indent = 0) const {
		vector<string> lines;
		lines.reserve(program.size());
		for (const auto& instruction : program) {
			const string prefix(indent, ' ');
			switch (instruction.kind) {
				case QueryInstruction::Kind::term: lines.push_back(prefix + "TERM{" + instruction.value + "}"); break;
				case QueryInstruction::Kind::and_: lines.push_back(prefix + "AND"); break;
				case QueryInstruction::Kind::or_: lines.push_back(prefix + "OR"); break;
				case QueryInstruction::Kind::not_: lines.push_back(prefix + "NOT"); break;
			}
		}
		return lines;
	}
};

/**
 * @return nullptrならパースエラー
 */
std::unique_ptr<QueryAST> parse_query(const string&s);

} // namespace RETRIEVE
