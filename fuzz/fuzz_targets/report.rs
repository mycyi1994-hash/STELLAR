//! SignedFeed on any bytes at all: a report nobody signed is never taken, and nothing a stranger can
//! send makes the contract fail in any way but a refusal.
//!
//! Two of the five nodes sign the fuzzed report for real in half the runs, so the parser behind the
//! signatures is reached too. Then the stored price is the median of what they signed. The same bytes
//! are also given as a new configuration: no bytes replace the nodes.
#![no_main]
use arbitrary::Arbitrary;
use k256::ecdsa::{RecoveryId, Signature, SigningKey};
use libfuzzer_sys::fuzz_target;
use orbit7_signed::{Feed, Nodes, Report, SignedFeed, SignedFeedClient};
use soroban_sdk::{
    symbol_short, testutils::Address as _, testutils::Ledger, vec, Address, Bytes, BytesN, Env,
    InvokeError, String, Vec,
};

const NOW: u64 = 1_797_346_800;

#[derive(Arbitrary, Debug)]
struct Input {
    signed: bool,
    /// Start from a well-formed report with these observations, or from raw bytes.
    observations: Option<std::vec::Vec<i64>>,
    age: u32,
    raw: std::vec::Vec<u8>,
    flips: std::vec::Vec<(u16, u8)>,
    context: [u8; 32],
    signatures: std::vec::Vec<[u8; 32]>,
}

fn word(x: i128) -> [u8; 32] {
    let mut w = [if x < 0 { 255 } else { 0 }; 32];
    w[16..].copy_from_slice(&x.to_be_bytes());
    w
}

fn address_of(e: &Env, k: &SigningKey) -> BytesN<20> {
    let p = k.verifying_key().to_encoded_point(false);
    let h = e
        .crypto()
        .keccak256(&Bytes::from_slice(e, &p.as_bytes()[1..]));
    let a: [u8; 20] = h.to_array()[12..].try_into().unwrap();
    BytesN::from_array(e, &a)
}

fuzz_target!(|x: Input| {
    let e = Env::default();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().set_timestamp(NOW);
    let keys: std::vec::Vec<SigningKey> = (1..6u8)
        .map(|i| SigningKey::from_slice(&[i; 32]).unwrap())
        .collect();
    let nodes = Nodes {
        chain: 1,
        count: 1,
        aggregator: BytesN::from_array(&e, &[1; 20]),
        digest: BytesN::from_array(&e, &[1; 32]),
        signers: Vec::from_iter(&e, keys.iter().map(|k| address_of(&e, k))),
        need: 2,
    };
    let asset = symbol_short!("NVDA");
    let feeds = vec![
        &e,
        Feed {
            asset: asset.clone(),
            nodes: nodes.clone(),
        },
    ];
    let watchers = vec![&e, Address::generate(&e)];
    let id = e.register(SignedFeed, (String::from_str(&e, "fuzz"), feeds, watchers));
    let feed = SignedFeedClient::new(&e, &id);

    let mut body = std::vec::Vec::new();
    let mut want = None;
    if let Some(mut o) = x.observations {
        o.truncate(40);
        o.sort();
        let time = NOW - (x.age % 100_000) as u64;
        for w in [time as i128, 0, 128, 0, o.len() as i128] {
            body.extend(word(w));
        }
        for p in &o {
            body.extend(word(*p as i128));
        }
        if x.flips.is_empty() && !o.is_empty() {
            want = Some((o[o.len() / 2] as i128, time));
        }
    } else {
        body = x.raw;
    }
    body.truncate(2_048);
    if !body.is_empty() {
        for (at, bit) in &x.flips {
            let i = *at as usize % body.len();
            body[i] ^= 1 << (bit % 8);
        }
    }
    let mut context = [1u8; 96];
    context[32..64].copy_from_slice(&x.context);
    let mut m: Bytes = e
        .crypto()
        .keccak256(&Bytes::from_slice(&e, &body))
        .to_bytes()
        .into();
    m.extend_from_array(&context);
    let hash = e.crypto().keccak256(&m).to_array();
    let signatures = if x.signed {
        Vec::from_iter(
            &e,
            keys[..2].iter().map(|k| {
                let (s, v): (Signature, RecoveryId) = k.sign_prehash_recoverable(&hash).unwrap();
                let mut b = [0u8; 65];
                b[..64].copy_from_slice(&s.to_bytes());
                b[64] = v.to_byte();
                BytesN::from_array(&e, &b)
            }),
        )
    } else {
        Vec::from_iter(
            &e,
            x.signatures.chunks(2).take(8).map(|c| {
                let mut b = [0u8; 65];
                b[..32].copy_from_slice(&c[0]);
                if let Some(s) = c.get(1) {
                    b[32..64].copy_from_slice(s);
                    b[64] = s[0] % 5;
                }
                BytesN::from_array(&e, &b)
            }),
        )
    };
    let report = Report {
        asset: asset.clone(),
        context: BytesN::from_array(&e, &context),
        report: Bytes::from_slice(&e, &body),
        signatures,
    };
    // Its digest is no hash of these bytes, so a report's own nodes cannot be made to vouch for them.
    match feed.try_replace_nodes(&Bytes::from_slice(&e, &body), &report) {
        Ok(_) => panic!("took over nodes from bytes that are no configuration"),
        Err(Err(InvokeError::Abort)) => panic!("failed without a reason"),
        Err(_) => assert_eq!(feed.nodes(&asset), nodes),
    }
    let r = feed.try_post(&vec![&e, report]);
    match r {
        Ok(_) => {
            assert!(x.signed, "a report nobody signed was taken");
            let q = feed.quotes(&vec![&e, asset]).get(0).unwrap();
            assert!(q.price > 0 && q.source_time <= NOW);
            if let Some(w) = want {
                assert_eq!((q.price, q.source_time), w);
            }
        }
        Err(Err(InvokeError::Abort)) => panic!("failed without a reason"),
        Err(_) => {}
    }
});
