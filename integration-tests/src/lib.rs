//! Tests only. They load the built contracts from `target`, because the
//! account and its policies use a different SDK version from the registry.
//! Run them with `make test`, which builds the contracts first.
#[cfg(test)]
mod company;
#[cfg(test)]
mod payments;
#[cfg(test)]
mod recovery;
#[cfg(test)]
mod setup;
#[cfg(test)]
mod types;
