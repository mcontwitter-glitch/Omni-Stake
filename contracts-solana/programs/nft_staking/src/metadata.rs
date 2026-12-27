//! Minimal, allocation-light Metaplex Token Metadata parser (legacy v1 layout), so the program can
//! verify collection membership / verified creators without pulling in the mpl crate.

use anchor_lang::prelude::Pubkey;

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedMetadata {
    pub update_authority: Pubkey,
    pub mint: Pubkey,
    pub creators: Vec<(Pubkey, bool)>,
    pub collection: Option<(Pubkey, bool)>,
}

/// Pool verification modes.
pub const VERIFY_COLLECTION: u8 = 0;
pub const VERIFY_CREATOR: u8 = 1;

struct Reader<'a> {
    d: &'a [u8],
    o: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let end = self.o.checked_add(n)?;
        let s = self.d.get(self.o..end)?;
        self.o = end;
        Some(s)
    }
    fn u8(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }
    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    fn pubkey(&mut self) -> Option<Pubkey> {
        Some(Pubkey::new_from_array(self.take(32)?.try_into().ok()?))
    }
    fn string(&mut self) -> Option<()> {
        let len = self.u32()? as usize;
        self.take(len).map(|_| ())
    }
}

pub fn parse(data: &[u8]) -> Option<ParsedMetadata> {
    let mut r = Reader { d: data, o: 0 };
    let key = r.u8()?;
    if key != 4 {
        return None; // Key::MetadataV1
    }
    let update_authority = r.pubkey()?;
    let mint = r.pubkey()?;
    r.string()?; // name
    r.string()?; // symbol
    r.string()?; // uri
    r.take(2)?; // seller_fee_basis_points
    let mut creators = Vec::new();
    if r.u8()? == 1 {
        let n = r.u32()? as usize;
        if n > 5 {
            return None;
        }
        for _ in 0..n {
            let k = r.pubkey()?;
            let verified = r.u8()? == 1;
            r.u8()?; // share
            creators.push((k, verified));
        }
    }
    r.u8()?; // primary_sale_happened
    r.u8()?; // is_mutable
    if r.u8()? == 1 {
        r.u8()?; // edition_nonce
    }
    if r.u8()? == 1 {
        r.u8()?; // token_standard
    }
    let collection = if r.u8()? == 1 {
        let verified = r.u8()? == 1;
        let k = r.pubkey()?;
        Some((k, verified))
    } else {
        None
    };
    Some(ParsedMetadata { update_authority, mint, creators, collection })
}

/// True when the NFT belongs to the pool: verified collection == key, or verified creator == key.
pub fn matches_pool(m: &ParsedMetadata, verify_mode: u8, key: &Pubkey) -> bool {
    match verify_mode {
        VERIFY_COLLECTION => matches!(m.collection, Some((k, true)) if &k == key),
        VERIFY_CREATOR => m.creators.iter().any(|(k, v)| *v && k == key),
        _ => false,
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn build(mint: Pubkey, creators: &[(Pubkey, bool)], collection: Option<(Pubkey, bool)>) -> Vec<u8> {
        let mut d = vec![4u8];
        d.extend_from_slice(&[9u8; 32]);
        d.extend_from_slice(mint.as_ref());
        for s in ["Apex Mech #1", "MECH", "https://example.com/1.json"] {
            d.extend_from_slice(&(s.len() as u32).to_le_bytes());
            d.extend_from_slice(s.as_bytes());
        }
        d.extend_from_slice(&500u16.to_le_bytes());
        if creators.is_empty() {
            d.push(0);
        } else {
            d.push(1);
            d.extend_from_slice(&(creators.len() as u32).to_le_bytes());
            for (k, v) in creators {
                d.extend_from_slice(k.as_ref());
                d.push(*v as u8);
                d.push(100);
            }
        }
        d.push(1); // primary sale
        d.push(1); // mutable
        d.extend_from_slice(&[1, 254]); // edition nonce
        d.extend_from_slice(&[1, 0]); // token standard NonFungible
        match collection {
            Some((k, v)) => {
                d.push(1);
                d.push(v as u8);
                d.extend_from_slice(k.as_ref());
            }
            None => d.push(0),
        }
        d.extend_from_slice(&[0u8; 64]); // trailing padding like real accounts
        d
    }

    #[test]
    fn parses_verified_collection() {
        let mint = Pubkey::new_unique();
        let col = Pubkey::new_unique();
        let m = parse(&build(mint, &[], Some((col, true)))).unwrap();
        assert_eq!(m.mint, mint);
        assert!(matches_pool(&m, VERIFY_COLLECTION, &col));
        assert!(!matches_pool(&m, VERIFY_COLLECTION, &Pubkey::new_unique()));
    }

    #[test]
    fn rejects_unverified_collection() {
        let col = Pubkey::new_unique();
        let m = parse(&build(Pubkey::new_unique(), &[], Some((col, false)))).unwrap();
        assert!(!matches_pool(&m, VERIFY_COLLECTION, &col));
    }

    #[test]
    fn verified_creator_mode() {
        let c1 = Pubkey::new_unique();
        let c2 = Pubkey::new_unique();
        let m = parse(&build(Pubkey::new_unique(), &[(c1, true), (c2, false)], None)).unwrap();
        assert!(matches_pool(&m, VERIFY_CREATOR, &c1));
        assert!(!matches_pool(&m, VERIFY_CREATOR, &c2)); // unverified creator
        assert!(!matches_pool(&m, 7, &c1));
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse(&[]).is_none());
        assert!(parse(&[1, 2, 3]).is_none());
        let mut d = build(Pubkey::new_unique(), &[], None);
        d.truncate(70);
        assert!(parse(&d).is_none());
    }
}
