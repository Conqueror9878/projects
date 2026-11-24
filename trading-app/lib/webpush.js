// Web Push (notifications to phones/desktops while the app is closed), using only node:crypto.
// Implements VAPID (RFC 8292) and aes128gcm message encryption (RFC 8291 / RFC 8188).
import crypto from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

// Only send to the browser vendors' push services (a subscription is just a URL; don't let it point anywhere else).
const PUSH_HOSTS = [/\.push\.services\.mozilla\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/,
                    /\.notify\.windows\.com$/, /^updates\.push\.services\.mozilla\.com$/];

export function validSubscription(sub) {
  try {
    const u = new URL(sub?.endpoint);
    return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname)) &&
      Buffer.from(sub.keys?.p256dh || "", "base64url").length === 65 &&
      Buffer.from(sub.keys?.auth || "", "base64url").length === 16;
  } catch { return false; }
}

/** Load (or create once) this server's VAPID key pair. */
export function loadVapid(dir) {
  const file = join(dir, "vapid.json");
  let jwk;
  try {
    jwk = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    jwk = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
    writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  }
  const publicRaw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
  return { publicKey: b64u(publicRaw), key: crypto.createPrivateKey({ key: jwk, format: "jwk" }) };
}

function vapidAuth(vapid, endpoint, subject) {
  const header = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign("sha256", Buffer.from(`${header}.${claims}`), { key: vapid.key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`;
}

/** Encrypt a payload for one subscription (RFC 8291, single aes128gcm record). */
export function encrypt(sub, payload) {
  const uaPublic = Buffer.from(sub.keys.p256dh, "base64url");
  const authSecret = Buffer.from(sub.keys.auth, "base64url");
  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);

  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "binary")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "binary")).subarray(0, 12);

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);   // record size
  header[20] = asPublic.length;     // key id length (65)
  return Buffer.concat([header, asPublic, body]);
}

/** Send one notification. Returns the push service's HTTP status (201 = accepted, 404/410 = subscription gone). */
export async function sendPush(vapid, sub, message, subject) {
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidAuth(vapid, sub.endpoint, subject),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "high",
    },
    body: encrypt(sub, JSON.stringify(message)),
    signal: AbortSignal.timeout(10000),
  });
  if (res.status >= 400) console.error("push", res.status, new URL(sub.endpoint).hostname, (await res.text()).slice(0, 200));
  return res.status;
}
