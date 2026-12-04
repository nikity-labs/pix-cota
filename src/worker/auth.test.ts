import { env, exports } from "cloudflare:workers";
import { http, HttpResponse } from "msw";
import { Base64, Bytes, Cbor, CoseKey, Ed25519, P256, Signature } from "ox";
import { encodeAbiParameters, keccak256 } from "viem";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import { rpId, loginPasskeyContext } from "../shared/passkey";
import { network } from "./test/setup";

const origin = "https://pix-cota.luizfneves.com";
const challengeSchema = z.object({ challenge: z.string() });

async function authRequest(path: string, cookie = "", body?: object) {
  return exports.default.fetch(
    new Request(`${origin}/api/auth${path}`, {
      headers: { origin, cookie, "content-type": "application/json" },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    }),
  );
}

const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

const base64url = (bytes: Uint8Array) => Base64.fromBytes(bytes, { url: true, pad: false });
const sha256 = async (bytes: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
const rpHash = () => sha256(Bytes.fromString(rpId));

async function beginRegistration() {
  const userResponse = await authRequest("/sign-in/anonymous", "", {});
  expect(userResponse.status).toBe(200);
  const { user } = z
    .object({ user: z.object({ id: z.string() }) })
    .parse(await userResponse.json());
  const optionsResponse = await authRequest(
    "/passkey/generate-register-options",
    cookies(userResponse),
  );
  expect(optionsResponse.status).toBe(200);
  const options = challengeSchema
    .extend({ pubKeyCredParams: z.array(z.object({ alg: z.number(), type: z.string() })) })
    .parse(await optionsResponse.json());
  return { user, options, cookie: `${cookies(userResponse)}; ${cookies(optionsResponse)}` };
}

async function enroll(
  challenge: string,
  cookie: string,
  credentialId: Uint8Array,
  key: Uint8Array,
) {
  const id = base64url(credentialId);
  const clientDataJSON = Bytes.fromString(
    JSON.stringify({ type: "webauthn.create", origin, challenge }),
  );
  // WebAuthn registration uses an unsigned `none` attestation with the public credential data.
  const authData = Bytes.concat(
    await rpHash(),
    Uint8Array.of(0x45, 0, 0, 0, 0), // user present, user verified, attested credentials; counter 0
    new Uint8Array(16), // AAGUID
    Uint8Array.of(0, credentialId.length),
    credentialId,
    key,
  );
  const attestationObject = Cbor.encode({ fmt: "none", attStmt: {}, authData }, { as: "Bytes" });
  return authRequest("/passkey/verify-registration", cookie, {
    response: {
      id,
      rawId: id,
      type: "public-key",
      response: {
        clientDataJSON: base64url(clientDataJSON),
        attestationObject: base64url(attestationObject),
      },
    },
  });
}

async function signIn(credentialId: Uint8Array, sign: (payload: Uint8Array) => Uint8Array) {
  const response = await authRequest("/passkey/generate-authenticate-options");
  expect(response.status).toBe(200);
  const { challenge } = challengeSchema.parse(await response.json());
  const id = base64url(credentialId);
  const clientDataJSON = Bytes.fromString(
    JSON.stringify({ type: "webauthn.get", origin, challenge }),
  );
  const authenticatorData = Bytes.concat(await rpHash(), Uint8Array.of(0x05, 0, 0, 0, 1));
  const signature = sign(Bytes.concat(authenticatorData, await sha256(clientDataJSON)));
  return authRequest("/passkey/verify-authentication", cookies(response), {
    response: {
      id,
      rawId: id,
      type: "public-key",
      response: {
        clientDataJSON: base64url(clientDataJSON),
        authenticatorData: base64url(authenticatorData),
        signature: base64url(signature),
      },
    },
  });
}

describe("passkey enrollment", () => {
  beforeAll(() => import("../shared/kernel"), 30_000);

  it("offers only ES256 and signs in with the same registered P-256 credential", async () => {
    const { user, options, cookie } = await beginRegistration();
    expect(options.pubKeyCredParams).toEqual([{ alg: -7, type: "public-key" }]);

    const credentialId = crypto.getRandomValues(new Uint8Array(32));
    const { publicKey, privateKey } = P256.createKeyPair();
    const cose = Bytes.fromHex(CoseKey.fromPublicKey(publicKey));
    const registered = await enroll(options.challenge, cookie, credentialId, cose);
    expect(registered.status).toBe(200);
    const credential = z
      .object({ userId: z.string(), publicKey: z.string(), credentialID: z.string() })
      .parse(await registered.json());
    expect(credential).toEqual({
      userId: user.id,
      publicKey: Base64.fromBytes(cose),
      credentialID: base64url(credentialId),
    });

    network.use(
      http.post("https://sepolia.base.org/", async ({ request }) => {
        const { id } = z
          .object({ id: z.number(), method: z.literal("eth_chainId") })
          .parse(await request.json());
        return HttpResponse.json({ jsonrpc: "2.0", id, result: "0x14a34" });
      }),
    );
    const { passkeyValidator } = await import("../shared/kernel");
    const validator = await passkeyValidator(credential);
    expect(await validator.getEnableData()).toBe(
      encodeAbiParameters(
        [{ type: "uint256" }, { type: "uint256" }, { type: "bytes32" }],
        [publicKey.x, publicKey.y, keccak256(credentialId)],
      ),
    );

    const session = await signIn(credentialId, (payload) =>
      Signature.toDerBytes(P256.sign({ payload, privateKey, hash: true })),
    );
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { id: user.id, isAnonymous: false } });
  });

  it("rejects an Ed25519 credential for new wallet enrollment and still accepts legacy login", async () => {
    const { user, options, cookie } = await beginRegistration();
    const credentialId = crypto.getRandomValues(new Uint8Array(32));
    const { publicKey, privateKey } = Ed25519.createKeyPair({ as: "Bytes" });
    const cose = Cbor.encode(
      new Map<number, number | Uint8Array>([
        [1, 1],
        [3, -8],
        [-1, 6],
        [-2, publicKey],
      ]),
      { as: "Bytes" },
    );
    const rejected = await enroll(options.challenge, cookie, credentialId, cose);
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({
      message: "A credencial deste aparelho não é compatível com a carteira.",
    });
    expect(
      await env.DB.prepare("select id from passkey where user_id = ?").bind(user.id).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare('select is_anonymous from "user" where id = ?').bind(user.id).first(),
    ).toEqual({ is_anonymous: 1 });

    // A previously enrolled credential can still authenticate with its original algorithm.
    await env.DB.prepare(
      "insert into passkey (id, user_id, credential_id, public_key, counter, device_type, backed_up) values (?, ?, ?, ?, 0, 'singleDevice', 0)",
    )
      .bind(crypto.randomUUID(), user.id, base64url(credentialId), Base64.fromBytes(cose))
      .run();
    const session = await signIn(credentialId, (payload) =>
      Ed25519.sign({ payload, privateKey, as: "Bytes" }),
    );
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { id: user.id } });
  });

  it("rejects an invalid P-256 point before storing the credential", async () => {
    const { user, options, cookie } = await beginRegistration();
    const credentialId = crypto.getRandomValues(new Uint8Array(32));
    const cose = CoseKey.fromPublicKey({ prefix: 4, x: 0n, y: 0n });
    const rejected = await enroll(options.challenge, cookie, credentialId, Bytes.fromHex(cose));
    expect(rejected.status).toBe(400);
    expect(
      await env.DB.prepare("select id from passkey where user_id = ?").bind(user.id).first(),
    ).toBeNull();
  });

  it("allows an extra login passkey only after P-256 wallet enrollment and pins the wallet", async () => {
    const { user, options, cookie } = await beginRegistration();
    const walletCredentialId = crypto.getRandomValues(new Uint8Array(32));
    const { publicKey: p256Pub } = P256.createKeyPair();
    const p256Cose = Bytes.fromHex(CoseKey.fromPublicKey(p256Pub));
    const enrolled = await enroll(options.challenge, cookie, walletCredentialId, p256Cose);
    expect(enrolled.status).toBe(200);
    const enrolledRow = z.object({ id: z.string() }).parse(await enrolled.json());

    network.use(
      http.post("https://sepolia.base.org/", async ({ request }) => {
        const body = z.object({ id: z.number(), method: z.string() }).parse(await request.json());
        if (body.method === "eth_chainId")
          return HttpResponse.json({ jsonrpc: "2.0", id: body.id, result: "0x14a34" });
        if (body.method === "eth_call")
          return HttpResponse.json({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: 3,
              message: "execution reverted",
              data: `0x6ca7b806${"1111111111111111111111111111111111111111".padStart(64, "0")}`,
            },
          });
        return HttpResponse.json({ jsonrpc: "2.0", id: body.id, result: "0x" });
      }),
    );
    const { getWallet, redemptionAccount } = await import("./wallet");
    await getWallet(env, user.id);
    // Simulate a legacy wallet row without passkey_id before adding a second login key.
    await env.DB.prepare("update wallets set passkey_id = null where user_id = ?")
      .bind(user.id)
      .run();

    const sessionCookie = cookies(enrolled) || (cookie.split(";")[0] ?? "");
    const loginOptionsResponse = await authRequest(
      `/passkey/generate-register-options?context=${loginPasskeyContext}`,
      sessionCookie,
    );
    expect(loginOptionsResponse.status).toBe(200);
    const loginOptions = challengeSchema
      .extend({ pubKeyCredParams: z.array(z.object({ alg: z.number(), type: z.string() })) })
      .parse(await loginOptionsResponse.json());
    expect(loginOptions.pubKeyCredParams.some(({ alg }) => alg === -8)).toBe(true);

    const edCredentialId = crypto.getRandomValues(new Uint8Array(32));
    const { publicKey: edPub, privateKey: edPriv } = Ed25519.createKeyPair({ as: "Bytes" });
    const edCose = Cbor.encode(
      new Map<number, number | Uint8Array>([
        [1, 1],
        [3, -8],
        [-1, 6],
        [-2, edPub],
      ]),
      { as: "Bytes" },
    );
    const extraLogin = await enroll(
      loginOptions.challenge,
      `${sessionCookie}; ${cookies(loginOptionsResponse)}`,
      edCredentialId,
      edCose,
    );
    expect(extraLogin.status).toBe(200);

    const pinnedWallet = await env.DB.prepare("select passkey_id from wallets where user_id = ?")
      .bind(user.id)
      .first<{ passkey_id: string | null }>();
    expect(pinnedWallet?.passkey_id).toBe(enrolledRow.id);

    const account = await redemptionAccount(env, user.id);
    expect(account.credential?.credentialID).toBe(base64url(walletCredentialId));

    const session = await signIn(edCredentialId, (payload) =>
      Ed25519.sign({ payload, privateKey: edPriv, as: "Bytes" }),
    );
    expect(session.status).toBe(200);
  });
});
