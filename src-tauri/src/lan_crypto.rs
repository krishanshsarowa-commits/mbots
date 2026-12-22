//! Zero-dependency, RFC-test-vector-verified cryptographic primitives for Bucket B.16
//! encrypted local-network pairing and session transport:
//! - RFC 2104 / RFC 4231 HMAC-SHA256
//! - RFC 5869 HKDF-SHA256
//! - RFC 7748 X25519 constant-time Montgomery ladder (TweetNaCl GF(2^255-19) field arithmetic)
//! - RFC 8439 ChaCha20 + HMAC-SHA256 Encrypt-then-MAC framed session transport with monotonic
//!   sequence numbers, direction separation, and strict replay/tamper/truncation rejection.

use crate::secrets::{constant_time_eq, fill_os_random};
use crate::usage::sha256_bytes;
use std::io::{Read, Write};

pub const MAX_FRAME_PLAINTEXT_BYTES: usize = 4 * 1024 * 1024;
const FRAME_DOMAIN_TAG: &[u8] = b"mbots-lan-v1";
const FRAME_HEADER_OVERHEAD: usize = 8 + 32; // 8-byte seq + 32-byte HMAC-SHA256 tag

// ---- RFC 2104 HMAC-SHA256 ----

pub fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let digest = sha256_bytes(key);
        k_block[..32].copy_from_slice(&digest);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }

    let mut inner = Vec::with_capacity(64 + data.len());
    for b in k_block {
        inner.push(b ^ 0x36);
    }
    inner.extend_from_slice(data);
    let inner_hash = sha256_bytes(&inner);

    let mut outer = Vec::with_capacity(64 + 32);
    for b in k_block {
        outer.push(b ^ 0x5c);
    }
    outer.extend_from_slice(&inner_hash);
    sha256_bytes(&outer)
}

// ---- RFC 5869 HKDF-SHA256 ----

pub fn hkdf_extract(salt: &[u8], ikm: &[u8]) -> [u8; 32] {
    if salt.is_empty() {
        hmac_sha256(&[0u8; 32], ikm)
    } else {
        hmac_sha256(salt, ikm)
    }
}

pub fn hkdf_expand(prk: &[u8; 32], info: &[u8], out_len: usize) -> Vec<u8> {
    assert!(out_len <= 255 * 32, "HKDF-SHA256 output limit exceeded");
    let mut okm = Vec::with_capacity(out_len);
    let mut prev: Vec<u8> = Vec::new();
    let mut counter: u8 = 1;
    while okm.len() < out_len {
        let mut msg = Vec::with_capacity(prev.len() + info.len() + 1);
        msg.extend_from_slice(&prev);
        msg.extend_from_slice(info);
        msg.push(counter);
        let t = hmac_sha256(prk, &msg);
        let take = (out_len - okm.len()).min(32);
        okm.extend_from_slice(&t[..take]);
        prev = t.to_vec();
        counter = counter.wrapping_add(1);
    }
    okm
}

// ---- RFC 7748 X25519 Constant-Time Scalar Multiplication (TweetNaCl GF(2^255-19)) ----

type Fe = [i64; 16];

const FE_ZERO: Fe = [0; 16];
const FE_ONE: Fe = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const FE_121665: Fe = [0xdb41, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

fn fe_car25519(o: &mut Fe) {
    for i in 0..16 {
        o[i] += 1 << 16;
        let c = o[i] >> 16;
        if i < 15 {
            o[i + 1] += c - 1;
        } else {
            o[0] += 38 * (c - 1);
        }
        o[i] -= c << 16;
    }
}

fn fe_sel25519(p: &mut Fe, q: &mut Fe, b: i64) {
    let c = !(b - 1);
    for i in 0..16 {
        let t = c & (p[i] ^ q[i]);
        p[i] ^= t;
        q[i] ^= t;
    }
}

fn fe_pack25519(n: &Fe) -> [u8; 32] {
    let mut t = *n;
    fe_car25519(&mut t);
    fe_car25519(&mut t);
    fe_car25519(&mut t);
    let mut m = FE_ZERO;
    for _ in 0..2 {
        m[0] = t[0] - 0xffed;
        for i in 1..15 {
            m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
            m[i - 1] &= 0xffff;
        }
        m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
        let b = (m[15] >> 16) & 1;
        m[14] &= 0xffff;
        fe_sel25519(&mut t, &mut m, 1 - b);
    }
    let mut o = [0u8; 32];
    for i in 0..16 {
        o[2 * i] = (t[i] & 0xff) as u8;
        o[2 * i + 1] = ((t[i] >> 8) & 0xff) as u8;
    }
    o
}

fn fe_unpack25519(n: &[u8; 32]) -> Fe {
    let mut o = FE_ZERO;
    for i in 0..16 {
        o[i] = (n[2 * i] as i64) + ((n[2 * i + 1] as i64) << 8);
    }
    o[15] &= 0x7fff;
    o
}

fn fe_add(a: &Fe, b: &Fe) -> Fe {
    let mut o = FE_ZERO;
    for i in 0..16 {
        o[i] = a[i] + b[i];
    }
    o
}

fn fe_sub(a: &Fe, b: &Fe) -> Fe {
    let mut o = FE_ZERO;
    for i in 0..16 {
        o[i] = a[i] - b[i];
    }
    o
}

fn fe_mul(a: &Fe, b: &Fe) -> Fe {
    let mut t = [0i64; 31];
    for i in 0..16 {
        for j in 0..16 {
            t[i + j] += a[i] * b[j];
        }
    }
    for i in 0..15 {
        t[i] += 38 * t[i + 16];
    }
    let mut o = FE_ZERO;
    o.copy_from_slice(&t[..16]);
    fe_car25519(&mut o);
    fe_car25519(&mut o);
    o
}

fn fe_sq(a: &Fe) -> Fe {
    fe_mul(a, a)
}

fn fe_inv25519(i: &Fe) -> Fe {
    let mut c = *i;
    for a in (0..=253).rev() {
        c = fe_sq(&c);
        if a != 2 && a != 4 {
            c = fe_mul(&c, i);
        }
    }
    c
}

/// RFC 7748 X25519 scalar multiplication: returns `scalar * u_coord`.
pub fn x25519(scalar: &[u8; 32], u_coord: &[u8; 32]) -> [u8; 32] {
    let mut z = *scalar;
    z[0] &= 248;
    z[31] &= 127;
    z[31] |= 64;

    let x = fe_unpack25519(u_coord);
    let mut a = FE_ONE;
    let mut b = x;
    let mut c = FE_ZERO;
    let mut d = FE_ONE;

    for i in (0..=254).rev() {
        let r = ((z[i >> 3] >> (i & 7)) & 1) as i64;
        fe_sel25519(&mut a, &mut b, r);
        fe_sel25519(&mut c, &mut d, r);
        let e = fe_add(&a, &c);
        a = fe_sub(&a, &c);
        c = fe_add(&b, &d);
        b = fe_sub(&b, &d);
        d = fe_sq(&e);
        let f = fe_sq(&a);
        a = fe_mul(&c, &a);
        c = fe_mul(&b, &e);
        let e2 = fe_add(&a, &c);
        a = fe_sub(&a, &c);
        b = fe_sq(&a);
        c = fe_sub(&d, &f);
        a = fe_mul(&c, &FE_121665);
        a = fe_add(&a, &d);
        c = fe_mul(&c, &a);
        a = fe_mul(&d, &f);
        d = fe_mul(&b, &x);
        b = fe_sq(&e2);
        fe_sel25519(&mut a, &mut b, r);
        fe_sel25519(&mut c, &mut d, r);
    }

    let c_inv = fe_inv25519(&c);
    let res = fe_mul(&a, &c_inv);
    fe_pack25519(&res)
}

pub fn x25519_basepoint(scalar: &[u8; 32]) -> [u8; 32] {
    let mut base = [0u8; 32];
    base[0] = 9;
    x25519(scalar, &base)
}

pub fn x25519_keypair() -> Result<([u8; 32], [u8; 32]), String> {
    let mut secret = [0u8; 32];
    fill_os_random(&mut secret)?;
    let public = x25519_basepoint(&secret);
    Ok((secret, public))
}

pub fn x25519_shared_secret(
    my_secret: &[u8; 32],
    their_public: &[u8; 32],
) -> Result<[u8; 32], String> {
    let shared = x25519(my_secret, their_public);
    // RFC 7748 Section 6.1: reject low-order points yielding an all-zero shared secret.
    if constant_time_eq(&shared, &[0u8; 32]) {
        return Err("Rejected invalid low-order key exchange peer key.".into());
    }
    Ok(shared)
}

// ---- RFC 8439 ChaCha20 Stream Cipher ----

#[inline]
fn quarter_round(state: &mut [u32; 16], a: usize, b: usize, c: usize, d: usize) {
    state[a] = state[a].wrapping_add(state[b]);
    state[d] ^= state[a];
    state[d] = state[d].rotate_left(16);

    state[c] = state[c].wrapping_add(state[d]);
    state[b] ^= state[c];
    state[b] = state[b].rotate_left(12);

    state[a] = state[a].wrapping_add(state[b]);
    state[d] ^= state[a];
    state[d] = state[d].rotate_left(8);

    state[c] = state[c].wrapping_add(state[d]);
    state[b] ^= state[c];
    state[b] = state[b].rotate_left(7);
}

pub fn chacha20_block(key: &[u8; 32], counter: u32, nonce: &[u8; 12]) -> [u8; 64] {
    let mut initial = [0u32; 16];
    initial[0] = 0x6170_7865;
    initial[1] = 0x3320_646e;
    initial[2] = 0x7962_2d32;
    initial[3] = 0x6b20_6574;
    for i in 0..8 {
        let off = i * 4;
        initial[4 + i] = u32::from_le_bytes([key[off], key[off + 1], key[off + 2], key[off + 3]]);
    }
    initial[12] = counter;
    for i in 0..3 {
        let off = i * 4;
        initial[13 + i] =
            u32::from_le_bytes([nonce[off], nonce[off + 1], nonce[off + 2], nonce[off + 3]]);
    }

    let mut working = initial;
    for _ in 0..10 {
        // Column rounds
        quarter_round(&mut working, 0, 4, 8, 12);
        quarter_round(&mut working, 1, 5, 9, 13);
        quarter_round(&mut working, 2, 6, 10, 14);
        quarter_round(&mut working, 3, 7, 11, 15);
        // Diagonal rounds
        quarter_round(&mut working, 0, 5, 10, 15);
        quarter_round(&mut working, 1, 6, 11, 12);
        quarter_round(&mut working, 2, 7, 8, 13);
        quarter_round(&mut working, 3, 4, 9, 14);
    }

    let mut out = [0u8; 64];
    for i in 0..16 {
        let word = working[i].wrapping_add(initial[i]);
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_le_bytes());
    }
    out
}

pub fn chacha20_xor(key: &[u8; 32], initial_counter: u32, nonce: &[u8; 12], input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    let mut counter = initial_counter;
    for chunk in input.chunks(64) {
        let block = chacha20_block(key, counter, nonce);
        for (i, &b) in chunk.iter().enumerate() {
            out.push(b ^ block[i]);
        }
        counter = counter.wrapping_add(1);
    }
    out
}

// ---- Authenticated Framed Transport (ChaCha20 + HMAC-SHA256 Encrypt-then-MAC) ----

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionRole {
    Client,
    Server,
}

#[derive(Debug, Clone)]
pub struct SessionCipher {
    domain_tag: &'static [u8],
    session_id: [u8; 16],
    send_enc_key: [u8; 32],
    send_mac_key: [u8; 32],
    send_nonce_base: [u8; 12],
    send_dir: u8,
    send_seq: u64,
    recv_enc_key: [u8; 32],
    recv_mac_key: [u8; 32],
    recv_nonce_base: [u8; 12],
    recv_dir: u8,
    recv_seq: u64,
}

impl SessionCipher {
    pub fn derive(
        role: SessionRole,
        shared_secret: &[u8; 32],
        transcript_hash: &[u8; 32],
    ) -> Self {
        Self::derive_with_domain(
            role,
            shared_secret,
            transcript_hash,
            b"mbots-lan-v1-session-keys",
            FRAME_DOMAIN_TAG,
        )
    }

    pub fn derive_with_domain(
        role: SessionRole,
        shared_secret: &[u8; 32],
        transcript_hash: &[u8; 32],
        hkdf_info: &[u8],
        domain_tag: &'static [u8],
    ) -> Self {
        let prk = hkdf_extract(transcript_hash, shared_secret);
        let key_material = hkdf_expand(&prk, hkdf_info, 168);
        let mut session_id = [0u8; 16];
        let mut c2s_enc = [0u8; 32];
        let mut c2s_mac = [0u8; 32];
        let mut s2c_enc = [0u8; 32];
        let mut s2c_mac = [0u8; 32];
        let mut c2s_nonce = [0u8; 12];
        let mut s2c_nonce = [0u8; 12];

        session_id.copy_from_slice(&key_material[0..16]);
        c2s_enc.copy_from_slice(&key_material[16..48]);
        c2s_mac.copy_from_slice(&key_material[48..80]);
        s2c_enc.copy_from_slice(&key_material[80..112]);
        s2c_mac.copy_from_slice(&key_material[112..144]);
        c2s_nonce.copy_from_slice(&key_material[144..156]);
        s2c_nonce.copy_from_slice(&key_material[156..168]);

        match role {
            SessionRole::Client => Self {
                domain_tag,
                session_id,
                send_enc_key: c2s_enc,
                send_mac_key: c2s_mac,
                send_nonce_base: c2s_nonce,
                send_dir: 0x01,
                send_seq: 0,
                recv_enc_key: s2c_enc,
                recv_mac_key: s2c_mac,
                recv_nonce_base: s2c_nonce,
                recv_dir: 0x02,
                recv_seq: 0,
            },
            SessionRole::Server => Self {
                domain_tag,
                session_id,
                send_enc_key: s2c_enc,
                send_mac_key: s2c_mac,
                send_nonce_base: s2c_nonce,
                send_dir: 0x02,
                send_seq: 0,
                recv_enc_key: c2s_enc,
                recv_mac_key: c2s_mac,
                recv_nonce_base: c2s_nonce,
                recv_dir: 0x01,
                recv_seq: 0,
            },
        }
    }

    fn frame_nonce(base: &[u8; 12], seq: u64) -> [u8; 12] {
        let mut n = *base;
        let seq_bytes = seq.to_le_bytes();
        for i in 0..8 {
            n[4 + i] ^= seq_bytes[i];
        }
        n
    }

    fn compute_tag(
        domain_tag: &[u8],
        mac_key: &[u8; 32],
        session_id: &[u8; 16],
        dir: u8,
        seq: u64,
        ciphertext: &[u8],
    ) -> [u8; 32] {
        let mut auth = Vec::with_capacity(domain_tag.len() + 16 + 1 + 8 + 4 + ciphertext.len());
        auth.extend_from_slice(domain_tag);
        auth.extend_from_slice(session_id);
        auth.push(dir);
        auth.extend_from_slice(&seq.to_be_bytes());
        auth.extend_from_slice(&(ciphertext.len() as u32).to_be_bytes());
        auth.extend_from_slice(ciphertext);
        hmac_sha256(mac_key, &auth)
    }

    /// Encrypts plaintext into an authenticated frame body (`[8B seq][ciphertext][32B HMAC]`)
    /// without a leading 4-byte length prefix — ideal for message-framed transports like WebSocket.
    pub fn encrypt_frame_body(&mut self, plaintext: &[u8]) -> Result<Vec<u8>, String> {
        if plaintext.len() > MAX_FRAME_PLAINTEXT_BYTES {
            return Err("Encrypted frame exceeds 4 MiB limit.".into());
        }
        let seq = self.send_seq;
        self.send_seq = self
            .send_seq
            .checked_add(1)
            .ok_or_else(|| "Session sequence counter exhausted.".to_string())?;
        let nonce = Self::frame_nonce(&self.send_nonce_base, seq);
        let ciphertext = chacha20_xor(&self.send_enc_key, 1, &nonce, plaintext);
        let tag = Self::compute_tag(
            self.domain_tag,
            &self.send_mac_key,
            &self.session_id,
            self.send_dir,
            seq,
            &ciphertext,
        );
        let mut body = Vec::with_capacity(FRAME_HEADER_OVERHEAD + ciphertext.len());
        body.extend_from_slice(&seq.to_be_bytes());
        body.extend_from_slice(&ciphertext);
        body.extend_from_slice(&tag);
        Ok(body)
    }

    pub fn encrypt_frame(&mut self, plaintext: &[u8]) -> Result<Vec<u8>, String> {
        let body = self.encrypt_frame_body(plaintext)?;
        let payload_len = body.len() as u32;
        let mut frame = Vec::with_capacity(4 + body.len());
        frame.extend_from_slice(&payload_len.to_be_bytes());
        frame.extend_from_slice(&body);
        Ok(frame)
    }

    pub fn decrypt_frame_body(&mut self, body: &[u8]) -> Result<Vec<u8>, String> {
        if body.len() < FRAME_HEADER_OVERHEAD {
            return Err("Truncated encrypted frame.".into());
        }
        let ct_len = body.len() - FRAME_HEADER_OVERHEAD;
        if ct_len > MAX_FRAME_PLAINTEXT_BYTES {
            return Err("Encrypted frame exceeds size cap.".into());
        }
        let seq = u64::from_be_bytes([
            body[0], body[1], body[2], body[3], body[4], body[5], body[6], body[7],
        ]);
        if seq != self.recv_seq {
            return Err("Encrypted frame sequence mismatch (possible replay or reorder).".into());
        }
        let ciphertext = &body[8..8 + ct_len];
        let tag = &body[8 + ct_len..];
        let expected_tag = Self::compute_tag(
            self.domain_tag,
            &self.recv_mac_key,
            &self.session_id,
            self.recv_dir,
            seq,
            ciphertext,
        );
        if !constant_time_eq(tag, &expected_tag) {
            return Err("Encrypted frame failed authentication.".into());
        }
        self.recv_seq = self
            .recv_seq
            .checked_add(1)
            .ok_or_else(|| "Receive sequence counter exhausted.".to_string())?;
        let nonce = Self::frame_nonce(&self.recv_nonce_base, seq);
        Ok(chacha20_xor(&self.recv_enc_key, 1, &nonce, ciphertext))
    }

    pub fn write_encrypted_frame<W: Write>(
        &mut self,
        writer: &mut W,
        plaintext: &[u8],
    ) -> Result<(), String> {
        let frame = self.encrypt_frame(plaintext)?;
        writer
            .write_all(&frame)
            .map_err(|e| format!("Failed to write encrypted LAN frame: {e}"))?;
        writer
            .flush()
            .map_err(|e| format!("Failed to flush encrypted LAN frame: {e}"))
    }

    pub fn read_encrypted_frame<R: Read>(&mut self, reader: &mut R) -> Result<Vec<u8>, String> {
        let mut len_buf = [0u8; 4];
        reader
            .read_exact(&mut len_buf)
            .map_err(|e| format!("Failed to read encrypted LAN frame header: {e}"))?;
        let body_len = u32::from_be_bytes(len_buf) as usize;
        if !(FRAME_HEADER_OVERHEAD..=MAX_FRAME_PLAINTEXT_BYTES + FRAME_HEADER_OVERHEAD)
            .contains(&body_len)
        {
            return Err("Invalid encrypted LAN frame length.".into());
        }
        let mut body = vec![0u8; body_len];
        reader
            .read_exact(&mut body)
            .map_err(|e| format!("Failed to read encrypted LAN frame body: {e}"))?;
        self.decrypt_frame_body(&body)
    }

    pub fn read_encrypted_frame_or_idle<R: Read>(
        &mut self,
        reader: &mut R,
    ) -> Result<Option<Vec<u8>>, String> {
        let mut len_buf = [0u8; 4];
        loop {
            match reader.read(&mut len_buf[..1]) {
                Ok(0) => return Err("Encrypted LAN peer closed connection.".into()),
                Ok(_) => break,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e)
                    if e.kind() == std::io::ErrorKind::TimedOut
                        || e.kind() == std::io::ErrorKind::WouldBlock =>
                {
                    return Ok(None);
                }
                Err(e) => return Err(format!("Failed to read encrypted LAN frame header: {e}")),
            }
        }
        reader
            .read_exact(&mut len_buf[1..])
            .map_err(|e| format!("Failed to read encrypted LAN frame header: {e}"))?;
        let body_len = u32::from_be_bytes(len_buf) as usize;
        if !(FRAME_HEADER_OVERHEAD..=MAX_FRAME_PLAINTEXT_BYTES + FRAME_HEADER_OVERHEAD)
            .contains(&body_len)
        {
            return Err("Invalid encrypted LAN frame length.".into());
        }
        let mut body = vec![0u8; body_len];
        reader
            .read_exact(&mut body)
            .map_err(|e| format!("Failed to read encrypted LAN frame body: {e}"))?;
        self.decrypt_frame_body(&body).map(Some)
    }
}

// ---- Encoding & Display Helpers ----

pub fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

#[allow(clippy::chunks_exact_to_as_chunks)]
pub fn hex_decode(input: &str) -> Result<Vec<u8>, String> {
    let trimmed = input.trim();
    if !trimmed.len().is_multiple_of(2) {
        return Err("Invalid hex length.".into());
    }
    let bytes = trimmed.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks_exact(2) {
        let hi = hex_nibble(pair[0])?;
        let lo = hex_nibble(pair[1])?;
        out.push((hi << 4) | lo);
    }
    Ok(out)
}

fn hex_nibble(c: u8) -> Result<u8, String> {
    match c {
        b'0'..=b'9' => Ok(c - b'0'),
        b'a'..=b'f' => Ok(c - b'a' + 10),
        b'A'..=b'F' => Ok(c - b'A' + 10),
        _ => Err("Invalid hex character.".into()),
    }
}

pub fn base64url_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((input.len() * 4).div_ceil(3));
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        }
    }
    out
}

pub fn base64url_decode(input: &str) -> Result<Vec<u8>, String> {
    let trimmed = input.trim().trim_end_matches('=');
    let mut vals = Vec::with_capacity(trimmed.len());
    for b in trimmed.bytes() {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            _ => return Err("Invalid base64url character.".into()),
        };
        vals.push(v);
    }
    if vals.len() % 4 == 1 {
        return Err("Invalid base64url length.".into());
    }
    let mut out = Vec::with_capacity((vals.len() * 3) / 4);
    for chunk in vals.chunks(4) {
        let n0 = chunk[0] as u32;
        let n1 = chunk[1] as u32;
        out.push(((n0 << 2) | (n1 >> 4)) as u8);
        if chunk.len() > 2 {
            let n2 = chunk[2] as u32;
            out.push((((n1 & 0x0f) << 4) | (n2 >> 2)) as u8);
            if chunk.len() > 3 {
                let n3 = chunk[3] as u32;
                out.push((((n2 & 0x03) << 6) | n3) as u8);
            }
        }
    }
    Ok(out)
}

/// Human-readable 16-hex-char device fingerprint (64 bits grouped as `XXXX-XXXX-XXXX-XXXX`).
pub fn format_device_fingerprint(digest: &[u8; 32]) -> String {
    let h = hex_encode(&digest[..8]).to_uppercase();
    format!("{}-{}-{}-{}", &h[0..4], &h[4..8], &h[8..12], &h[12..16])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc4231_hmac_sha256_vectors() {
        // Test Case 1
        let k1 = [0x0bu8; 20];
        let d1 = b"Hi There";
        assert_eq!(
            hex_encode(&hmac_sha256(&k1, d1)),
            "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
        );
        // Test Case 2
        let k2 = b"Jefe";
        let d2 = b"what do ya want for nothing?";
        assert_eq!(
            hex_encode(&hmac_sha256(k2, d2)),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        // Test Case 6 (key longer than block size 64)
        let k6 = [0xaau8; 131];
        let d6 = b"Test Using Larger Than Block-Size Key - Hash Key First";
        assert_eq!(
            hex_encode(&hmac_sha256(&k6, d6)),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    #[test]
    fn rfc5869_hkdf_sha256_vector() {
        let ikm = hex_decode("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b").unwrap();
        let salt = hex_decode("000102030405060708090a0b0c").unwrap();
        let info = hex_decode("f0f1f2f3f4f5f6f7f8f9").unwrap();
        let prk = hkdf_extract(&salt, &ikm);
        assert_eq!(
            hex_encode(&prk),
            "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5"
        );
        let okm = hkdf_expand(&prk, &info, 42);
        assert_eq!(
            hex_encode(&okm),
            "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
        );
    }

    #[test]
    fn rfc7748_x25519_vectors_and_low_order_rejection() {
        // RFC 7748 Section 6.1 Alice & Bob key exchange
        let alice_priv: [u8; 32] =
            hex_decode("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a")
                .unwrap()
                .try_into()
                .unwrap();
        let alice_pub = x25519_basepoint(&alice_priv);
        assert_eq!(
            hex_encode(&alice_pub),
            "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a"
        );

        let bob_priv: [u8; 32] =
            hex_decode("5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb")
                .unwrap()
                .try_into()
                .unwrap();
        let bob_pub = x25519_basepoint(&bob_priv);
        assert_eq!(
            hex_encode(&bob_pub),
            "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f"
        );

        let shared_ab = x25519_shared_secret(&alice_priv, &bob_pub).unwrap();
        let shared_ba = x25519_shared_secret(&bob_priv, &alice_pub).unwrap();
        assert_eq!(shared_ab, shared_ba);
        assert_eq!(
            hex_encode(&shared_ab),
            "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742"
        );

        // RFC 7748 Section 5.2: 1,000-iteration test vector
        let mut k = [0u8; 32];
        k[0] = 9;
        let mut u = k;
        for _ in 0..1000 {
            let next = x25519(&k, &u);
            u = k;
            k = next;
        }
        assert_eq!(
            hex_encode(&k),
            "684cf59ba83309552800ef566f2f4d3c1c3887c49360e3875f2eb94d99532c51"
        );

        // Low-order all-zero public point must be rejected
        assert!(x25519_shared_secret(&alice_priv, &[0u8; 32]).is_err());
    }

    #[test]
    fn rfc8439_chacha20_block_and_encryption_vectors() {
        let key: [u8; 32] = hex_decode(
            "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
        )
        .unwrap()
        .try_into()
        .unwrap();
        let nonce: [u8; 12] = hex_decode("000000000000004a00000000")
            .unwrap()
            .try_into()
            .unwrap();
        let plaintext = b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.";
        let ct = chacha20_xor(&key, 1, &nonce, plaintext);
        assert_eq!(
            hex_encode(&ct),
            "6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0b\
             f91b65c5524733ab8f593dabcd62b3571639d624e65152ab8f530c359f0861d8\
             07ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab7793736\
             5af90bbf74a35be6b40b8eedf2785e42874d"
        );
        assert_eq!(chacha20_xor(&key, 1, &nonce, &ct), plaintext);
    }

    #[test]
    fn session_cipher_round_trip_and_rejects_tamper_replay_and_direction_swap() {
        let shared = sha256_bytes(b"shared-test-secret");
        let transcript = sha256_bytes(b"handshake-transcript");
        let mut client = SessionCipher::derive(SessionRole::Client, &shared, &transcript);
        let mut server = SessionCipher::derive(SessionRole::Server, &shared, &transcript);

        let f0 = client.encrypt_frame(b"hello home").unwrap();
        assert_eq!(server.decrypt_frame_body(&f0[4..]).unwrap(), b"hello home");

        // Replay of f0 must fail sequence check
        assert!(server.decrypt_frame_body(&f0[4..]).is_err());

        // Tampering ciphertext bit must fail MAC verification
        let mut f1 = client.encrypt_frame(b"second message").unwrap();
        f1[14] ^= 0x01;
        assert!(server.decrypt_frame_body(&f1[4..]).is_err());

        // Direction swap (feeding server-bound frame back to client) must fail MAC verification
        let s0 = server.encrypt_frame(b"reply from home").unwrap();
        assert!(server.decrypt_frame_body(&s0[4..]).is_err());
        assert_eq!(client.decrypt_frame_body(&s0[4..]).unwrap(), b"reply from home");

        // Truncated frame rejected
        assert!(client.decrypt_frame_body(&[0u8; 10]).is_err());
    }
}
