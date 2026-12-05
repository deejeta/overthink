# Pack: security (authentication, encryption, secrets, web attacks)

## Never invent cryptography

- Use a vetted library: Web Crypto / Node `crypto`, libsodium, Python
  `cryptography`. No home-made ciphers, XOR "encryption", or schemes you
  designed. Base64 and hex are encodings, not encryption.
- Hashing, encryption and signing are different jobs. Pick the right one and say
  which you used.

## Passwords

- Hash with Argon2id or bcrypt (cost 12 or more) using the library's own
  salt handling. Never SHA-256/MD5 for passwords, never reversible encryption.
- Compare secrets, tokens and signatures in constant time
  (`crypto.timingSafeEqual`, Python `hmac.compare_digest`), never `==`.

## Encryption

- Use authenticated encryption: AES-256-GCM or ChaCha20-Poly1305 (or
  libsodium `secretbox` / Python `Fernet`). Never ECB, never CBC without a MAC.
- A nonce/IV is never reused with the same key. Generate a fresh random one per
  message (96-bit for AES-GCM) and store it alongside the ciphertext.
- Randomness for tokens, keys, IVs and ids comes from a CSPRNG:
  `crypto.randomBytes`/`randomUUID`, `crypto.getRandomValues` in the browser,
  Python `secrets`. Never `Math.random()` or Python `random`.

## Secrets and keys

- Secrets come from environment or a secret manager, never source code,
  committed files, client bundles or logs. Check `.gitignore` covers `.env`.
- One key per purpose. Don't reuse an encryption key for signing.
- Never disable TLS certificate checks (`rejectUnauthorized: false`,
  `verify=False`, `NODE_TLS_REJECT_UNAUTHORIZED=0`) to make something work.

## Sessions and tokens

- Session cookies: `HttpOnly`, `Secure`, `SameSite=Lax` (or `Strict`). Cookie
  auth on state-changing requests needs CSRF protection.
- JWTs: verify the signature with an explicit algorithm allowlist (never accept
  `none`), check `exp`, `aud` and `iss`, keep them short-lived. The payload is
  readable by anyone: no secrets in it. Prefer HttpOnly cookies to
  `localStorage` for tokens.

## Authorization and web attacks

- Check authorization on the server for every request, including that the
  user owns the specific record (`/orders/123` must not show someone else's).
  Hiding a button is not access control.
- Rate-limit login, signup, password reset and other abuse-prone endpoints.
  Error messages don't reveal whether an account exists.
- CORS lists explicit origins; never `*` together with credentials.
- Escape output (XSS); parameterise queries (injection); validate uploads by
  type and size and never serve them as executable; when fetching a URL a user
  supplied, block internal addresses (SSRF).

## Report

- In the report, list every security-relevant choice you made (algorithm,
  library, where keys live) so the reviewer can check it.

## Lessons from reviews (append one line per real mistake: date, what, rule)
