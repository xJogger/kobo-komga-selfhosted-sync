const PUBLIC_CACHE = { "Cache-Control": "public, max-age=3600" };
const NO_STORE = { "Cache-Control": "no-store" };
const MAX_CONTENT_LENGTH = 65_536;

function json(value, headers) {
  return {
    body: JSON.stringify(value),
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  };
}

const noContent = { status: 204 };
const notFound = { status: 404 };
const payloadTooLarge = { ...json({ error: "payload_too_large" }), status: 413 };
const fallback = json({}, NO_STORE);
const emptyList = json([]);
const emptyObject = json({});
const success = json({ Result: "Success" });
const webPage = {
  body: "<html><body></body></html>",
  headers: { "Content-Type": "text/html; charset=utf-8" },
};
const buildInfo = {
  body: '<?xml version="1.0" encoding="utf-8"?><BuildInfo>'
    + "<project>OneStore</project><environment>self-hosted</environment>"
    + "<configuration>Release</configuration><build_number>1</build_number><build_id>1</build_id>"
    + "<repository>local</repository><branch>local</branch><revision>local</revision>"
    + "<build_name>OneStore</build_name><build_date>2000-01-01 00:00:00</build_date>"
    + "<built_by>local</built_by><description>Compatibility response</description>"
    + "<app_version>1.0.0.0</app_version><db_sync_baseline>2000-01-01</db_sync_baseline></BuildInfo>",
  headers: { "Content-Type": "application/xml; charset=utf-8", ...PUBLIC_CACHE },
};

const exactRoutes = new Map([
  ["/", noContent],
  ["/generate_204", noContent],
  ["/buildinfo.xml", buildInfo],
  ["/buildinf.xml", buildInfo],
  ["/version", json({ version: "1" }, PUBLIC_CACHE)],
  ["/oauth/token", json({
    access_token: "dummy-kobo-access-token",
    refresh_token: "dummy-kobo-refresh-token",
    expires_in: 31536000,
    token_type: "Bearer",
  }, NO_STORE)],
  ["/oauth/userinfo", json({ sub: "kobo-local-user" }, NO_STORE)],
  ["/v1/library/sync", json([], { ...NO_STORE, "x-kobo-synctoken": "e30=" })],
  ["/api/v3/content/checkforchanges", emptyList],
  ["/api/v1/ReadingSessions", json({ result: "Success" })],
  ["/api/AuthenticatedReferral/client/v1/getLink", emptyObject],
  ["/CrossDomainSignIn", webPage],
  ["/ActivateOnWeb", webPage],
]);

const libraryStatePath = /^\/v1\/library\/[^/]+\/state$/i;
const libraryStateUpdated = json({ RequestResult: "Success", UpdateResults: [] });

// Exact paths win. Among regex locations the first match wins, as in Nginx.
const patternRoutes = [
  [/^\/0*1\.0\/UpgradeCheck\//i, json({
    UpgradeType: 0,
    UpgradeURL: "",
    ReleaseNoteURL: "",
    Data: "",
  }, PUBLIC_CACHE)],
  [/^\/v1\/auth\/(device|refresh|exchange|rakuten_token_exchange)$/i, json({
    AccessToken: "dummy-access-token",
    RefreshToken: "dummy-refresh-token",
    TokenType: "Bearer",
    TrackingId: "00000000-0000-0000-0000-000000000000",
    UserKey: "",
  }, NO_STORE)],
  [/^\/v1\/library\/[^/]+\/metadata$/i, emptyList],
  [/^\/v1\/library\/[^/]+\/preview$/i, json({ RequestResult: "Success" })],
  [/^\/v1\/library\/(downloadkeys|downloadlink|search|borrow)$/i, emptyObject],
  [/^\/v1\/library\/tags(\/.*)?$/i, emptyList],
  [/^\/v1\/library\/[^/]+$/i, emptyList],
  [/^\/v1\/analytics\/gettests$/i, json({ Result: "Success", TestKey: "" })],
  [/^\/v1\/(analytics\/event|funnelmetrics|products\/ftefeedback|affiliate|notifications\/registration|user\/add-device)$/i, success],
  [/^\/v1\/user\/(profile|platform|loyalty\/benefits|currency\/convert)$/i, emptyObject],
  [/^\/v1\/user\/(library|browsehistory|recommendations|wishlist|ratings|reviews)(\/.*)?$/i, emptyList],
  [/^\/v1\/(assets|categories|deals|products|products\/.*|configuration|store\/.*)$/i, emptyList],
  [/^\/v2\/(activity|configuration|contributors|products|tracking|user|users)(\/.*)?$/i, emptyList],
  [/^\/api\/(v2|internal)\//i, emptyList],
  [/^\/api\/v3\/content\/.*\/annotations\/.*\/attachments/i, emptyObject],
  [/^\/api\/UserStorage\/Metadata/i, emptyList],
  [/^\/(userguide|dictionaries)/i, notFound],
  [/^\/(signup|signin|ExternalSignIn|terms|inclusion|account|ebooks|help|privacy|plus|redeem|p\/|List\/|Search|checkout|LinkDropbox|linkcloudstorage|linkinstapaper|linkpocket)/i, webPage],
];

function normalizePath(pathname) {
  // Nginx decodes percent escapes before matching locations, including slashes.
  const decoded = pathname.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
  const segments = [];
  for (const segment of decoded.split("/")) {
    if (segment === "..") {
      segments.pop();
    } else if (segment && segment !== ".") {
      segments.push(segment);
    }
  }
  const trailingSlash = segments.length > 0 && /(?:\/|\/\.\.?)$/.test(decoded);
  return "/" + segments.join("/") + (trailingSlash ? "/" : "");
}

function authorizationRedirect(url) {
  const state = (url.searchParams.get("state") ?? "")
    .replace(/[\r\n]/g, "")
    // Encode characters that cannot be sent literally or would be trimmed from the header.
    .replace(/[^\x20-\x7e]| +$/gu, (character) => encodeURIComponent(character));

  return {
    status: 302,
    headers: {
      ...NO_STORE,
      Location: `kobo://UserAuthenticated?code=dummy-kobo-oauth-code&state=${state}`,
    },
  };
}

function initialization(origin) {
  return json({
    Resources: {
      device_auth: `${origin}/v1/auth/device`,
      device_refresh: `${origin}/v1/auth/refresh`,
      library_sync: `${origin}/v1/library/sync`,
      library_metadata: `${origin}/v1/library/{Ids}/metadata`,
      reading_state: `${origin}/v1/library/{Ids}/state`,
      get_tests_request: `${origin}/v1/analytics/gettests`,
      post_analytics_event: `${origin}/v1/analytics/event`,
      reading_services_host: origin,
      image_host: origin,
      image_url_template: `${origin}/book-images/{ImageId}/{Width}/{Height}/false/image.jpg`,
      image_url_quality_template: `${origin}/book-images/{ImageId}/{Width}/{Height}/{Quality}/{IsGreyscale}/image.jpg`,
      use_one_store: "True",
      kobo_onestorelibrary_enabled: "False",
      kobo_audiobooks_enabled: "False",
      kobo_dropbox_link_account_enabled: "False",
      kobo_googledrive_link_account_enabled: "False",
      instapaper_enabled: "False",
    },
  }, { ...NO_STORE, "x-kobo-apitoken": "e30=" });
}

function routeRequest(request) {
  if (Number.parseInt(request.headers.get("Content-Length"), 10) > MAX_CONTENT_LENGTH) {
    return payloadTooLarge;
  }
  if (request.method === "OPTIONS") {
    return noContent;
  }

  const url = new URL(request.url);
  const path = normalizePath(url.pathname);
  const origin = `https://${url.host}`;

  switch (path) {
    case "/.well-known/openid-configuration":
      return json({
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        userinfo_endpoint: `${origin}/oauth/userinfo`,
      }, NO_STORE);
    case "/oauth/authorize":
      return authorizationRedirect(url);
    case "/v1/initialization":
      return initialization(origin);
  }

  const exact = exactRoutes.get(path);
  if (exact) {
    return exact;
  }
  if (libraryStatePath.test(path)) {
    return request.method === "PUT" ? libraryStateUpdated : emptyList;
  }

  return patternRoutes.find(([pattern]) => pattern.test(path))?.[1] ?? fallback;
}

export function handleRequest(request) {
  const { status = 200, headers, body = null } = routeRequest(request);
  return new Response(request.method === "HEAD" ? null : body, { status, headers });
}

export default {
  fetch(request) {
    return handleRequest(request);
  },
};
