//! Tests only. A contract that calls another keeps its own copy of the types that cross the call,
//! so that each one builds alone and its binary holds nothing of the other's. Nothing in the
//! language ties the copies: one that drifts would build, pass its own tests against its own fakes,
//! and fail on chain. This crate holds the one test that reads every copy as it goes over the wire
//! and fails if two differ.
#![no_std]

#[cfg(test)]
mod test;
