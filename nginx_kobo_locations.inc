# Kobo compatibility responses -- public template
#
# This file is included by both the HTTP and HTTPS virtual hosts.
# It is intended for an already activated and logged-in Kobo. It does not
# implement real Kobo account login or a real Kobo Store.

# ----------------------------------------------------------------------
# Connectivity checks
# ----------------------------------------------------------------------

# Path used by the equal-length libnickel patch.
location = /buildinf.xml {
    default_type application/xml;
    return 200 '<?xml version="1.0" encoding="utf-8"?><BuildInfo><project>OneStore</project><environment>self-hosted</environment><configuration>Release</configuration><build_number>1</build_number><build_id>1</build_id><repository>local</repository><branch>local</branch><revision>local</revision><build_name>OneStore</build_name><build_date>2000-01-01 00:00:00</build_date><built_by>local</built_by><description>Compatibility response</description><app_version>1.0.0.0</app_version><db_sync_baseline>2000-01-01</db_sync_baseline></BuildInfo>';
}

# Compatibility path for an unpatched path or another firmware variation.
location = /buildinfo.xml {
    default_type application/xml;
    return 200 '<?xml version="1.0" encoding="utf-8"?><BuildInfo><project>OneStore</project><environment>self-hosted</environment><configuration>Release</configuration><build_number>1</build_number><build_id>1</build_id><repository>local</repository><branch>local</branch><revision>local</revision><build_name>OneStore</build_name><build_date>2000-01-01 00:00:00</build_date><built_by>local</built_by><description>Compatibility response</description><app_version>1.0.0.0</app_version><db_sync_baseline>2000-01-01</db_sync_baseline></BuildInfo>';
}

location = /generate_204 {
    return 204;
}

location = /version {
    default_type application/json;
    return 200 '{"version":"1"}';
}

# ----------------------------------------------------------------------
# Kobo OAuth / OIDC
# ----------------------------------------------------------------------

location = /.well-known/openid-configuration {
    default_type application/json;
    add_header Cache-Control "no-store" always;
    return 200 '{"authorization_endpoint":"https://e.example.com/oauth/authorize","token_endpoint":"https://e.example.com/oauth/token","userinfo_endpoint":"https://e.example.com/oauth/userinfo"}';
}

# Keep the state query parameter intact. This is not a real login.
location = /oauth/authorize {
    add_header Cache-Control "no-store" always;
    return 302 "kobo://UserAuthenticated?code=dummy-kobo-oauth-code&state=$arg_state";
}

# Compatible with authorization_code and refresh_token parsing.
location = /oauth/token {
    default_type application/json;
    add_header Cache-Control "no-store" always;
    return 200 '{"access_token":"dummy-kobo-access-token","refresh_token":"dummy-kobo-refresh-token","expires_in":31536000,"token_type":"Bearer"}';
}

location = /oauth/userinfo {
    default_type application/json;
    add_header Cache-Control "no-store" always;
    return 200 '{"sub":"kobo-local-user"}';
}

# ----------------------------------------------------------------------
# Firmware upgrade check
# ----------------------------------------------------------------------

location ~* "^/00001\.0/UpgradeCheck/" {
    default_type application/json;
    return 200 '{"UpgradeType":0,"UpgradeURL":"","ReleaseNoteURL":"","Data":""}';
}

# Optional compatibility path when the request was not padded by the patch.
location ~* "^/1\.0/UpgradeCheck/" {
    default_type application/json;
    return 200 '{"UpgradeType":0,"UpgradeURL":"","ReleaseNoteURL":"","Data":""}';
}

# ----------------------------------------------------------------------
# Store API fallback/no-op responses
# ----------------------------------------------------------------------
#
# Real Komga content synchronization must continue to use:
#   /kobo/<KOMGA_API_KEY>/v1/library/sync
#
# The endpoints below only prevent an accidentally redirected official service
# URL from returning HTML or an incompatible 404 response.

location = /v1/initialization {
    default_type application/json;
    add_header x-kobo-apitoken "e30=" always;
    return 200 '{"Resources":{"device_auth":"https://e.example.com/v1/auth/device","device_refresh":"https://e.example.com/v1/auth/refresh","library_sync":"https://e.example.com/v1/library/sync","library_metadata":"https://e.example.com/v1/library/{Ids}/metadata","reading_state":"https://e.example.com/v1/library/{Ids}/state","get_tests_request":"https://e.example.com/v1/analytics/gettests","post_analytics_event":"https://e.example.com/v1/analytics/event","reading_services_host":"https://e.example.com","image_host":"https://e.example.com","image_url_template":"https://e.example.com/book-images/{ImageId}/{Width}/{Height}/false/image.jpg","image_url_quality_template":"https://e.example.com/book-images/{ImageId}/{Width}/{Height}/{Quality}/{IsGreyscale}/image.jpg","use_one_store":"True","kobo_onestorelibrary_enabled":"False","kobo_audiobooks_enabled":"False","kobo_dropbox_link_account_enabled":"False","kobo_googledrive_link_account_enabled":"False","instapaper_enabled":"False"}}';
}

location ~* "^/v1/auth/(device|refresh|exchange|rakuten_token_exchange)$" {
    default_type application/json;
    return 200 '{"AccessToken":"dummy-access-token","RefreshToken":"dummy-refresh-token","TokenType":"Bearer","TrackingId":"00000000-0000-0000-0000-000000000000","UserKey":""}';
}

location = /v1/library/sync {
    default_type application/json;
    add_header x-kobo-synctoken "e30=" always;
    return 200 '[]';
}

location ~* "^/v1/library/[^/]+/metadata$" {
    default_type application/json;
    return 200 '[]';
}

location ~* "^/v1/library/[^/]+/state$" {
    default_type application/json;
    if ($request_method = PUT) {
        return 200 '{"RequestResult":"Success","UpdateResults":[]}';
    }
    return 200 '[]';
}

location ~* "^/v1/library/[^/]+/preview$" {
    default_type application/json;
    return 200 '{"RequestResult":"Success"}';
}

location ~* "^/v1/library/(downloadkeys|downloadlink|search|borrow)$" {
    default_type application/json;
    return 200 '{}';
}

location ~* "^/v1/library/tags(/.*)?$" {
    default_type application/json;
    return 200 '[]';
}

location ~* "^/v1/library/[^/]+$" {
    default_type application/json;
    return 200 '[]';
}

location ~* "^/v1/analytics/gettests$" {
    default_type application/json;
    return 200 '{"Result":"Success","TestKey":""}';
}

location ~* "^/v1/(analytics/event|funnelmetrics|products/ftefeedback|affiliate|notifications/registration|user/add-device)$" {
    default_type application/json;
    return 200 '{"Result":"Success"}';
}

location ~* "^/v1/user/(profile|platform|loyalty/benefits|currency/convert)$" {
    default_type application/json;
    return 200 '{}';
}

location ~* "^/v1/user/(library|browsehistory|recommendations|wishlist|ratings|reviews)(/.*)?$" {
    default_type application/json;
    return 200 '[]';
}

location ~* "^/v1/(assets|categories|deals|products|products/.*|configuration|store/.*)$" {
    default_type application/json;
    return 200 '[]';
}

location ~* "^/v2/(activity|configuration|contributors|products|tracking|user|users)(/.*)?$" {
    default_type application/json;
    return 200 '[]';
}

location ~* "^/api/(v2|internal)/" {
    default_type application/json;
    return 200 '[]';
}

# ----------------------------------------------------------------------
# Reading services fallback
# ----------------------------------------------------------------------

location = /api/v3/content/checkforchanges {
    default_type application/json;
    return 200 '[]';
}

location ~* "^/api/v3/content/.*/annotations/.*/attachments" {
    default_type application/json;
    return 200 '{}';
}

location = /api/v1/ReadingSessions {
    default_type application/json;
    return 200 '{"result":"Success"}';
}

location ~* "^/api/UserStorage/Metadata" {
    default_type application/json;
    return 200 '[]';
}

# ----------------------------------------------------------------------
# Authorization and legacy web fallback
# ----------------------------------------------------------------------

location = /api/AuthenticatedReferral/client/v1/getLink {
    default_type application/json;
    return 200 '{}';
}

location = /CrossDomainSignIn {
    default_type text/html;
    return 200 '<html><body></body></html>';
}

location = /ActivateOnWeb {
    default_type text/html;
    return 200 '<html><body></body></html>';
}

# A 404 means there is no local dictionary/user-guide update.
location ~* "^/(userguide|dictionaries)" {
    return 404;
}

location ~* "^/(signup|signin|ExternalSignIn|terms|inclusion|account|ebooks|help|privacy|plus|redeem|p/|List/|Search|checkout|LinkDropbox|linkcloudstorage|linkinstapaper|linkpocket)" {
    default_type text/html;
    return 200 '<html><body></body></html>';
}

location = / {
    return 204;
}
