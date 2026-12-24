WASM := target/wasm32v1-none/release

.PHONY: build web web-build test demo demo-live watch fuzz budget compare lint check

build:
	stellar contract build

node_modules: package-lock.json
	npm ci
	touch node_modules

# Signs test domains in the browser, with the same code that the tests use.
TESTCHAIN := target/wasm32-unknown-unknown/release/testchain.wasm
$(TESTCHAIN): $(wildcard crates/testchain/src/*.rs crates/dnssec/src/*.rs) Cargo.lock
	cargo rustc -p testchain --lib --crate-type cdylib --release --target wasm32-unknown-unknown

# The app, at http://localhost:5173. It uses the contracts on testnet.
web: node_modules $(TESTCHAIN)
	npm run dev -w web

# The app as static files in web/dist, for any web host.
web-build: node_modules $(TESTCHAIN)
	npm run build -w web

# The integration tests run the built contracts.
test: build node_modules
	cargo test
	npm test

# Real payments on testnet, allowed and refused. Creates its own wallets. Rust
# signs the test domains, so it is built before the first payment.
demo: node_modules
	cargo build --quiet -p testchain
	npm start -w demo --silent

# Pays a real domain that has published a payment record:
# make demo-live DOMAIN=example.com
demo-live: node_modules
	npm run live -w demo --silent -- $(DOMAIN)

# Submits every change in the domains' DNS to the registry, until stopped:
# make watch DOMAINS="acme.com other.net" ACCOUNT=C...
watch: node_modules
	npm run watch -w demo --silent -- $(if $(ACCOUNT),--account $(ACCOUNT)) $(DOMAINS)

# The random-input tests again, longer and from a new seed. To repeat a run,
# pass the seed it printed: make fuzz SEED=123
SEED ?= $(shell date +%s)
fuzz:
	@echo "seed $(SEED)"
	FUZZ_SEED=$(SEED) FUZZ_ROUNDS=15000 \
		cargo test --release -p dnssec --test second_verifier -- --nocapture random_input

# Runs the built registry and fails if one proof uses over 200M instructions.
budget: build
	REGISTRY_WASM=$(CURDIR)/$(WASM)/registry.wasm \
		cargo test -- --ignored --nocapture proof_fits_the_budget

# Fails if this source does not build the registry and account on testnet.
compare: build
	@for name in registry account; do \
		hash=$$(sha256sum $(WASM)/$$name.wasm | cut -d' ' -f1); \
		grep -q "\"$${name}WasmHash\": \"$$hash\"" deployments/testnet.json \
			&& echo "$$name: same as on testnet" \
			|| { echo "$$name: differs from testnet ($$hash)"; exit 1; }; \
	done

lint: node_modules
	cargo fmt --check
	cargo clippy --all-targets -- -D warnings
	npm run typecheck

check: test budget lint
