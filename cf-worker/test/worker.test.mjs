import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import worker, { handleRequest } from "../src/index.mjs";

const JSON_TYPE = "application/json; charset=utf-8";
const XML_TYPE = "application/xml; charset=utf-8";
const HTML_TYPE = "text/html; charset=utf-8";
const PUBLIC_CACHE = "public, max-age=3600";
const NO_STORE = "no-store";
const nginxLocations = readFileSync(new URL("../../nginx_kobo_locations.inc", import.meta.url), "utf8");

function request(path, options) {
  return new Request(new URL(path, "https://kb.malpha.cc"), options);
}

function nginxExactBody(path) {
  const start = nginxLocations.indexOf(`location = ${path} {\n`);
  assert.notEqual(start, -1, path);
  const block = nginxLocations.slice(start).split("\n}")[0];
  const match = block.match(/return 200 '([^']+)';/);
  assert.ok(match, path);
  return match[1];
}

async function assertJson(response, expected, headers = {}, status = 200) {
  assert.equal(response.status, status);
  assert.deepEqual(Object.fromEntries(response.headers), { "content-type": JSON_TYPE, ...headers });
  const text = await response.text();
  assert.deepEqual(JSON.parse(text), expected);
  assert.equal(text, JSON.stringify(expected));
}

for (const path of ["/buildinfo.xml", "/buildinf.xml"]) {
  test(`${path} serves the exact BuildInfo XML on HTTP and HTTPS without redirecting`, async () => {
    for (const protocol of ["http:", "https:"]) {
      const response = handleRequest(request(`${protocol}//kb.malpha.cc${path}?probe=1`));
      assert.equal(response.status, 200);
      assert.deepEqual(Object.fromEntries(response.headers), {
        "content-type": XML_TYPE,
        "cache-control": PUBLIC_CACHE,
      });
      assert.equal(response.headers.get("location"), null);
      const xml = await response.text();
      assert.match(xml, /^<\?xml version="1\.0" encoding="utf-8"\?><BuildInfo>(?:<([a-z_]+)>[^<&]+<\/\1>)+<\/BuildInfo>$/);
      assert.equal(xml, nginxExactBody(path));
    }
  });
}

test("the root and connectivity probe return empty 204 responses", async () => {
  for (const path of ["/", "/generate_204"]) {
    const response = handleRequest(request(path));
    assert.equal(response.status, 204);
    assert.deepEqual(Object.fromEntries(response.headers), {});
    assert.equal(response.body, null);
    assert.equal(await response.text(), "");
  }
});

test("version reports the static version with public caching", async () => {
  await assertJson(handleRequest(request("/version")), { version: "1" }, { "cache-control": PUBLIC_CACHE });
});

const origins = [
  ["http://kb.malpha.cc", "https://kb.malpha.cc"],
  ["https://koboapi.malpha.cc", "https://koboapi.malpha.cc"],
  ["https://kobo-upgrade.malpha.cc", "https://kobo-upgrade.malpha.cc"],
  ["https://kobo-upgrades.malpha.cc", "https://kobo-upgrades.malpha.cc"],
  ["http://custom.example.com:8080", "https://custom.example.com:8080"],
];

for (const [path, headers] of [
  ["/.well-known/openid-configuration", { "cache-control": NO_STORE }],
  ["/v1/initialization", { "cache-control": NO_STORE, "x-kobo-apitoken": "e30=" }],
]) {
  test(`${path} returns the exact Nginx JSON with the incoming host and port`, async () => {
    for (const [base, origin] of origins) {
      const response = handleRequest(request(base + path, {
        headers: { Host: "ignored.example.com", "X-Forwarded-Host": "also-ignored.example.com" },
      }));
      const expected = nginxExactBody(path).replaceAll("https://e.example.com", origin);
      await assertJson(response, JSON.parse(expected), headers);
    }
  });
}

const koboRedirect = "kobo://UserAuthenticated?code=dummy-kobo-oauth-code&state=";

test("authorization redirects to Kobo with the first decoded state value", async () => {
  for (const [query, state] of [
    ["", ""],
    ["?other=1", ""],
    ["?state=", ""],
    ["?state=abc-._~%2B%2F%3D&state=second", "abc-._~+/="],
    ["?state=a+b", "a b"],
  ]) {
    const response = handleRequest(request("/oauth/authorize" + query));
    assert.equal(response.status, 302);
    assert.deepEqual(Object.fromEntries(response.headers), {
      "cache-control": NO_STORE,
      location: koboRedirect + state,
    });
  }
});

test("authorization strips CRLF and safely represents Unicode and control characters", () => {
  const response = handleRequest(request("/oauth/authorize?state=a%0D%0AX-Injected%3Ayes%0Db%0Ac"));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), koboRedirect + "aX-Injected:yesbc");
  assert.equal(response.headers.has("x-injected"), false);

  const encoded = handleRequest(request("/oauth/authorize?state=%E4%B9%A6%00%09+"));
  assert.equal(encoded.status, 302);
  assert.equal(encoded.headers.get("location"), koboRedirect + "%E4%B9%A6%00%09%20");
});

test("OAuth token POST returns the exact lowercase fields", async () => {
  const path = "/oauth/token";
  const response = handleRequest(request(path, {
    method: "POST",
    body: "grant_type=refresh_token",
  }));
  await assertJson(response, JSON.parse(nginxExactBody(path)), { "cache-control": NO_STORE });
});

test("OAuth userinfo returns the fixed subject", async () => {
  await assertJson(handleRequest(request("/oauth/userinfo")), { sub: "kobo-local-user" }, { "cache-control": NO_STORE });
});

test("upgrade check accepts unpadded and zero-padded firmware paths case-insensitively", async () => {
  for (const path of [
    "/1.0/UpgradeCheck/a/b/c/d/e",
    "/00001.0/upgradecheck/a",
    "/000001.0/UPGRADECHECK/a",
    "/01.0/UpgradeCheck/",
  ]) {
    await assertJson(handleRequest(request(path)), {
      UpgradeType: 0,
      UpgradeURL: "",
      ReleaseNoteURL: "",
      Data: "",
    }, { "cache-control": PUBLIC_CACHE });
  }
});

test("all device auth endpoints return the dummy auth fields", async () => {
  for (const operation of ["device", "refresh", "exchange", "rakuten_token_exchange"]) {
    await assertJson(handleRequest(request(`/V1/Auth/${operation}`, { method: "POST" })), {
      AccessToken: "dummy-access-token",
      RefreshToken: "dummy-refresh-token",
      TokenType: "Bearer",
      TrackingId: "00000000-0000-0000-0000-000000000000",
      UserKey: "",
    }, { "cache-control": NO_STORE });
  }
});

test("the exact library sync path returns its sync token", async () => {
  await assertJson(handleRequest(request("/v1/library/sync")), [], {
    "cache-control": NO_STORE,
    "x-kobo-synctoken": "e30=",
  });
  await assertJson(handleRequest(request("/v1/library/SYNC")), []);
});

test("library state treats PUT as an update and returns an empty list for other methods", async () => {
  const path = "/v1/library/1/state";
  await assertJson(handleRequest(request(path, { method: "PUT", body: "{}" })), {
    RequestResult: "Success",
    UpdateResults: [],
  });
  for (const method of ["GET", "POST"]) {
    await assertJson(handleRequest(request(path, { method })), []);
  }
  await assertJson(handleRequest(request("/V1/LIBRARY/1/STATE")), []);
});

const libraryActions = ["downloadkeys", "downloadlink", "search", "borrow"];
const analyticsActions = ["analytics/event", "funnelmetrics", "products/ftefeedback", "affiliate", "notifications/registration", "user/add-device"];
const userObjects = ["profile", "platform", "loyalty/benefits", "currency/convert"];
const userCollections = ["library", "browsehistory", "recommendations", "wishlist", "ratings", "reviews"];
const catalogPaths = ["assets", "categories", "deals", "products", "products/item", "configuration", "store/item", "store/"];
const storeV2Paths = ["activity", "configuration", "contributors", "products", "tracking", "user", "users"];

const jsonCases = [
  ["library metadata", ["/v1/library/1,2/MetaData"], []],
  ["library preview", ["/v1/library/1/Preview"], { RequestResult: "Success" }],
  ["library actions", libraryActions.map((action) => "/V1/Library/" + action), {}],
  ["library tags", ["/v1/library/tags", "/v1/library/TAGS/123/items"], []],
  ["single library item", ["/v1/library/123"], []],
  ["analytics tests", ["/v1/Analytics/GetTests"], { Result: "Success", TestKey: "" }],
  ["analytics and account events", analyticsActions.map((path) => "/V1/" + path), { Result: "Success" }],
  ["user objects", userObjects.map((path) => "/V1/User/" + path), {}],
  ["user collections", userCollections.flatMap((path) => [`/v1/user/${path}`, `/V1/User/${path}/item`]), []],
  ["catalog endpoints", catalogPaths.map((path) => "/V1/" + path), []],
  ["v2 endpoints", storeV2Paths.flatMap((path) => [`/v2/${path}`, `/V2/${path}/item`]), []],
  ["internal and v2 APIs", ["/api/INTERNAL/item", "/API/V2/", "/api/v2/item"], []],
  ["content changes", ["/api/v3/content/checkforchanges"], []],
  ["attachment requests", ["/API/v3/CONTENT/id/Annotations/id/Attachments/attachment-id"], {}],
  ["reading sessions", ["/api/v1/ReadingSessions"], { result: "Success" }],
  ["storage metadata", ["/api/UserStorage/Metadata", "/api/userstorage/metadata/books"], []],
  ["authenticated referral", ["/api/AuthenticatedReferral/client/v1/getLink"], {}],
];

for (const [group, paths, value] of jsonCases) {
  test(group, async () => {
    for (const path of paths) {
      await assertJson(handleRequest(request(path + "?test=1")), value);
    }
  });
}

test("authorization and legacy web pages return the exact HTML body", async () => {
  for (const path of [
    "/CrossDomainSignIn", "/ActivateOnWeb", "/SIGNUP/start", "/SignIn", "/externalsignin",
    "/Terms", "/inclusion", "/accounting", "/eBooks", "/help/article", "/privacy",
    "/PLUS", "/Redeem", "/P/item", "/list/item", "/search?q=book", "/checkout",
    "/LINKDROPBOX", "/linkcloudstorage", "/LinkInstapaper", "/linkpocket",
  ]) {
    const response = handleRequest(request(path));
    assert.equal(response.status, 200, path);
    assert.deepEqual(Object.fromEntries(response.headers), { "content-type": HTML_TYPE }, path);
    assert.equal(await response.text(), "<html><body></body></html>", path);
  }
});

test("user guide and dictionary prefixes return an empty 404", async () => {
  for (const path of ["/userguide", "/userguide-v2", "/dictionaries", "/DiCtIoNaRiEs/en"]) {
    const response = handleRequest(request(path));
    assert.equal(response.status, 404);
    assert.equal(response.body, null);
    assert.equal(await response.text(), "");
  }
});

test("unknown paths and near misses return a non-cacheable empty JSON object", async () => {
  for (const path of [
    "/not-a-real-endpoint", "/BUILDINFO.XML", "/version/next", "/V1/Initialization",
    "/oauth/token/", "/1.0/UpgradeCheck", "/2.0/UpgradeCheck/a", "/v1/auth/device/other",
    "/v1/library/1/state/other", "/api/v2", "/api/v3/content/checkforchanges/next",
    "/api/v1/readingsessions", "/api/AuthenticatedReferral/client/v1/getlink",
    "/crossdomainsignin", "/activateonweb", "/p", "/list",
  ]) {
    await assertJson(handleRequest(request(path)), {}, { "cache-control": NO_STORE });
  }
});

test("location matching decodes escapes, merges slashes and resolves relative segments", async () => {
  const response = handleRequest(request("https://kb.malpha.cc//%62uildinfo.xml?query=/version"));
  assert.equal(await response.text(), nginxExactBody("/buildinfo.xml"));
  await assertJson(handleRequest(request("/v1/library%2fdiscard%2f..%2fsync")), [], {
    "cache-control": NO_STORE,
    "x-kobo-synctoken": "e30=",
  });
  await assertJson(handleRequest(request("/version/%2f.")), {}, { "cache-control": NO_STORE });
});

test("HEAD preserves GET status and headers with no body", async () => {
  for (const path of ["/buildinfo.xml", "/version", "/v1/initialization", "/v1/library/sync",
    "/oauth/authorize?state=example", "/v1/library/1/state", "/ActivateOnWeb", "/dictionaries", "/", "/unknown"]) {
    const get = handleRequest(request(path, { method: "GET" }));
    const head = handleRequest(request(path, { method: "HEAD" }));
    assert.equal(head.status, get.status, path);
    assert.deepEqual(Object.fromEntries(head.headers), Object.fromEntries(get.headers), path);
    assert.equal(head.body, null, path);
    assert.equal(await head.text(), "", path);
  }
});

test("OPTIONS returns an empty 204 for known and unknown paths", async () => {
  for (const path of ["/", "/v1/initialization", "/userguide", "/unknown"]) {
    const response = handleRequest(request(path, { method: "OPTIONS" }));
    assert.equal(response.status, 204);
    assert.deepEqual(Object.fromEntries(response.headers), {});
    assert.equal(await response.text(), "");
  }
});

test("the declared content length limit rejects only values above 64 KiB", async () => {
  const path = "/v1/library/1/state";
  for (const length of ["0", "65535", "65536", undefined]) {
    const headers = length === undefined ? {} : { "content-length": length };
    await assertJson(handleRequest(request(path, { method: "PUT", headers })), {
      RequestResult: "Success",
      UpdateResults: [],
    });
  }
  const headers = { "content-length": "65537" };
  await assertJson(handleRequest(request(path, { method: "PUT", headers })), { error: "payload_too_large" }, {}, 413);
  const head = handleRequest(request(path, { method: "HEAD", headers }));
  assert.equal(head.status, 413);
  assert.equal(head.headers.get("content-type"), JSON_TYPE);
  assert.equal(await head.text(), "");
});

test("the module Worker fetch delegates to handleRequest", async () => {
  await assertJson(await worker.fetch(request("/version")), { version: "1" }, { "cache-control": PUBLIC_CACHE });
});

test("the disabled libnickel template preserves UTF-8 byte lengths, schemes and paths", () => {
  const yaml = readFileSync(new URL("../libnickel.malpha.cc.yaml", import.meta.url), "utf8");
  // Parse the template's kobopatch subset using its indentation and quoted strings.
  const lines = yaml.split(/\r?\n/).filter((line) => line.trim() && !line.trimStart().startsWith("#"));
  const [patch, enabled, description, patchGroup, ...replacements] = lines;
  assert.equal(patch, "connectivity_urls:");
  assert.equal(enabled, "  - Enabled: no");
  assert.match(description, /^  - Description: "[^"]+"$/);
  assert.equal(patchGroup, "  - PatchGroup: connectivity");
  const expected = [
    ["http://www.kobo.com/buildinfo.xml", "http://kb.malpha.cc/buildinfo.xml", 33],
    ["http://api.ereaderupgrade.com", "http://kobo-upgrade.malpha.cc", 29],
    ["http://api.ereaderupgrades.com", "http://kobo-upgrades.malpha.cc", 30],
    ["https://api.ereaderupgrade.com", "https://kobo-upgrade.malpha.cc", 30],
    ["https://api.ereaderupgrades.com", "https://kobo-upgrades.malpha.cc", 31],
    ["https://api.kobobooks.com/1.0/UpgradeCheck/%1/%2/%3/%4/%5", "https://koboapi.malpha.cc/1.0/UpgradeCheck/%1/%2/%3/%4/%5", 57],
  ];
  assert.equal(replacements.length, expected.length * 3);

  for (const [index, [expectedFind, expectedReplace, expectedBytes]] of expected.entries()) {
    const [directive, findLine, replaceLine] = replacements.slice(index * 3, index * 3 + 3);
    assert.equal(directive, "  - FindReplaceString:");
    const findMatch = findLine.match(/^      Find: +(".*")$/);
    const replaceMatch = replaceLine.match(/^      Replace: +(".*")$/);
    assert.ok(findMatch && replaceMatch, directive);
    const find = JSON.parse(findMatch[1]);
    const replace = JSON.parse(replaceMatch[1]);
    assert.equal(find, expectedFind);
    assert.equal(replace, expectedReplace);
    assert.equal(Buffer.byteLength(find, "utf8"), expectedBytes, find);
    assert.equal(Buffer.byteLength(replace, "utf8"), expectedBytes, replace);
    assert.equal(new URL(find).protocol, new URL(replace).protocol);
    assert.equal(new URL(find).pathname, new URL(replace).pathname);
  }
});
