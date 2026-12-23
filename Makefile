WASM := target/wasm32v1-none/release

.PHONY: build test budget check

build:
	stellar contract build

test:
	cargo test
	npm ci --prefix prover
	npm test --prefix prover

# Runs the built registry and fails if one proof uses over 200M instructions.
budget: build
	REGISTRY_WASM=$(CURDIR)/$(WASM)/registry.wasm \
		cargo test -p registry -- --ignored --nocapture proof_fits_the_budget

check: test budget
	cargo fmt --check
	cargo clippy --all-targets -- -D warnings
	npm run typecheck --prefix prover
