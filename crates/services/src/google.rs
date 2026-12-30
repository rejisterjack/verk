//! Desktop authorization precedes database access. No token is sent to React.
use openidconnect::{
    AuthorizationCode, ClientId, ClientSecret, IssuerUrl, Nonce, OAuth2TokenResponse,
    PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, TokenResponse,
    core::{CoreClient, CoreProviderMetadata},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::json;
use std::time::Duration;
use verk_domain::{DomainError, DomainResult, now_ms, random_token};

const CALLBACK: &str = "http://127.0.0.1:23817/api/setup/callback";
fn client_id() -> DomainResult<String> {
    std::env::var("GOOGLE_OAUTH_CLIENT_ID")
        .ok()
        .or_else(|| option_env!("VERK_GOOGLE_DESKTOP_ID").map(str::to_owned))
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            DomainError::Unavailable(
                "This build has no Google desktop OAuth client configured.".into(),
            )
        })
}
fn oauth_error<T>(_: T) -> DomainError {
    DomainError::unauthorized("Google sign-in failed or expired. Try again.")
}
fn drive_error<T>(_: T) -> DomainError {
    DomainError::Unavailable(
        "Cannot access Google Drive app data. Check permissions or import your recovery key."
            .into(),
    )
}
pub struct Pending {
    state: String,
    nonce: Nonce,
    verifier: PkceCodeVerifier,
    expires: i64,
}
pub struct Identity {
    pub sub: String,
    pub email: String,
    pub name: String,
    access: String,
    expires: i64,
    client: reqwest::Client,
    #[cfg(test)]
    test_origin: Option<String>,
}
impl Drop for Identity {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.access);
    }
}
impl Pending {
    pub fn start() -> DomainResult<(Self, String)> {
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let state = random_token(32);
        let nonce = Nonce::new_random();
        let auth = url::Url::parse_with_params(
            "https://accounts.google.com/o/oauth2/v2/auth",
            &[
                ("client_id", client_id()?.as_str()),
                ("redirect_uri", CALLBACK),
                ("response_type", "code"),
                (
                    "scope",
                    "openid email profile https://www.googleapis.com/auth/drive.appdata",
                ),
                ("prompt", "select_account"),
                ("state", &state),
                ("nonce", nonce.secret()),
                ("code_challenge", challenge.as_str()),
                ("code_challenge_method", "S256"),
            ],
        )
        .map_err(oauth_error)?;
        Ok((
            Self {
                state,
                nonce,
                verifier,
                expires: now_ms() + 600_000,
            },
            auth.into(),
        ))
    }
    pub fn matches(&self, state: &str) -> bool {
        self.expires > now_ms()
            && verk_domain::constant_time_eq(state.as_bytes(), self.state.as_bytes())
    }
    pub async fn finish(self, code: String) -> DomainResult<Identity> {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(25))
            .build()
            .map_err(oauth_error)?;
        let metadata = CoreProviderMetadata::discover_async(
            IssuerUrl::new("https://accounts.google.com".into()).map_err(oauth_error)?,
            &http,
        )
        .await
        .map_err(oauth_error)?;
        let secret = std::env::var("GOOGLE_OAUTH_CLIENT_SECRET")
            .ok()
            .or_else(|| option_env!("VERK_GOOGLE_DESKTOP_SECRET").map(str::to_owned));
        let client = CoreClient::from_provider_metadata(
            metadata,
            ClientId::new(client_id()?),
            secret.map(ClientSecret::new),
        )
        .set_auth_type(openidconnect::AuthType::RequestBody)
        .set_redirect_uri(RedirectUrl::new(CALLBACK.into()).map_err(oauth_error)?);
        let tokens = client
            .exchange_code(AuthorizationCode::new(code))
            .map_err(oauth_error)?
            .set_pkce_verifier(self.verifier)
            .request_async(&http)
            .await
            .map_err(oauth_error)?;
        let id = tokens.id_token().ok_or_else(|| oauth_error(()))?;
        let claims = id
            .claims(&client.id_token_verifier(), &self.nonce)
            .map_err(oauth_error)?;
        if claims.email_verified() != Some(true) {
            return Err(oauth_error(()));
        }
        let email = claims
            .email()
            .ok_or_else(|| oauth_error(()))?
            .as_str()
            .to_lowercase();
        let name = claims
            .name()
            .and_then(|names| names.get(None))
            .map(|name| name.as_str().to_string())
            .unwrap_or_else(|| email.clone());
        Ok(Identity {
            sub: claims.subject().as_str().into(),
            name,
            email,
            access: tokens.access_token().secret().clone(),
            expires: now_ms() + 900_000,
            client: http,
            #[cfg(test)]
            test_origin: None,
        })
    }
}
impl Identity {
    #[cfg(test)]
    pub fn fixture() -> Self {
        Self {
            sub: "test-owner".into(),
            email: "owner@example.test".into(),
            name: "Owner".into(),
            client: reqwest::Client::new(),
            test_origin: None,
            access: String::new(),
            expires: now_ms() + 300_000,
        }
    }

    #[cfg(test)]
    pub(crate) fn fixture_at(origin: String) -> Self {
        let mut user = Self::fixture();
        user.test_origin = Some(origin);
        user.access = "fixture".into();
        user
    }

    pub fn valid(&self) -> bool {
        now_ms() < self.expires
    }
    fn endpoint(&self, path: &str) -> String {
        #[cfg(test)]
        if let Some(origin) = &self.test_origin {
            return format!("{origin}{path}");
        }
        format!("https://www.googleapis.com{path}")
    }

    async fn send(&self, request: reqwest::RequestBuilder) -> DomainResult<reqwest::Response> {
        if !self.valid() {
            return Err(oauth_error(()));
        }
        let response = request
            .bearer_auth(&self.access)
            .send()
            .await
            .map_err(drive_error)?;
        if !response.status().is_success() {
            return Err(drive_error(()));
        }
        Ok(response)
    }

    // Only small Verk JSON documents belong here. Never include Google error bodies in errors.
    async fn json<T: DeserializeOwned>(&self, request: reqwest::RequestBuilder) -> DomainResult<T> {
        serde_json::from_slice(&self.document(request).await?).map_err(drive_error)
    }
    pub(crate) async fn legacy_profile(&self, id: &str) -> DomainResult<serde_json::Value> {
        let request = self
            .client
            .get(self.endpoint(&format!("/drive/v3/files/{id}?alt=media")));
        Ok(serde_json::from_slice(&self.document(request).await?)
            .unwrap_or(serde_json::Value::Null))
    }
    async fn document(&self, request: reqwest::RequestBuilder) -> DomainResult<Vec<u8>> {
        let mut response = self.send(request).await?;
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(drive_error)? {
            if data.len() + chunk.len() > 64 * 1024 {
                return Err(drive_error(()));
            }
            data.extend_from_slice(&chunk);
        }
        Ok(data)
    }

    async fn files(&self, name: &str) -> DomainResult<Vec<String>> {
        Ok(self
            .list_files(&format!("name = '{name}' and trashed = false"))
            .await?
            .into_iter()
            .map(|(id, _)| id)
            .collect())
    }

    pub(crate) async fn profile_files(&self) -> DomainResult<Vec<(String, String)>> {
        self.list_files("name contains 'verk-connection' and trashed = false")
            .await
    }

    async fn list_files(&self, query: &str) -> DomainResult<Vec<(String, String)>> {
        #[derive(Deserialize)]
        struct File {
            id: String,
            name: String,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Page {
            files: Vec<File>,
            next_page_token: Option<String>,
            #[serde(default)]
            incomplete_search: bool,
        }
        let mut ids = Vec::new();
        let mut token = None;
        for _ in 0..8 {
            let mut request = self.client.get(self.endpoint("/drive/v3/files")).query(&[
                ("q", query),
                ("spaces", "appDataFolder"),
                ("fields", "nextPageToken,incompleteSearch,files(id,name)"),
                ("pageSize", "100"),
            ]);
            if let Some(page) = token {
                request = request.query(&[("pageToken", page)]);
            }
            let page: Page = self.json(request).await?;
            if page.incomplete_search
                || page.files.iter().any(|file| {
                    file.id.is_empty()
                        || !file
                            .id
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
                })
            {
                return Err(drive_error(()));
            }
            ids.extend(page.files.into_iter().map(|file| (file.id, file.name)));
            token = page.next_page_token;
            if token.is_none() {
                return Ok(ids);
            }
        }
        Err(drive_error(()))
    }

    async fn unique_file(&self, name: &str) -> DomainResult<Option<String>> {
        let mut ids = self.files(name).await?;
        if ids.len() > 1 {
            return Err(drive_error(()));
        }
        Ok(ids.pop())
    }

    pub(crate) async fn download<T: DeserializeOwned>(&self, id: &str) -> DomainResult<T> {
        self.json(
            self.client
                .get(self.endpoint(&format!("/drive/v3/files/{id}?alt=media"))),
        )
        .await
    }

    async fn create_file(&self, name: &str, data: &str) -> DomainResult<()> {
        let boundary = random_token(24);
        let metadata = json!({"name":name,"parents":["appDataFolder"]});
        let body = format!(
            "--{boundary}\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n--{boundary}\r\nContent-Type: application/json\r\n\r\n{data}\r\n--{boundary}--\r\n"
        );
        self.send(
            self.client
                .post(self.endpoint("/upload/drive/v3/files?uploadType=multipart"))
                .header(
                    "Content-Type",
                    format!("multipart/related; boundary={boundary}"),
                )
                .body(body),
        )
        .await?;
        Ok(())
    }

    pub async fn key(&self, id: &str, version: i32, create: bool) -> DomainResult<String> {
        self.workspace_key(id, version, create.then(|| random_token(32)))
            .await
    }

    pub(crate) async fn ensure_recovered_key(
        &self,
        id: &str,
        version: i32,
        verified: &str,
    ) -> DomainResult<()> {
        let actual = zeroize::Zeroizing::new(
            self.workspace_key(id, version, Some(verified.to_owned()))
                .await?,
        );
        if actual.as_str() != verified {
            return Err(drive_error(()));
        }
        Ok(())
    }

    // Only a definitive absence permits creation. Never patch a workspace key.
    async fn workspace_key(
        &self,
        id: &str,
        version: i32,
        missing: Option<String>,
    ) -> DomainResult<String> {
        if id.is_empty()
            || id.len() > 128
            || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
            || version < 1
        {
            return Err(drive_error(()));
        }
        #[cfg(test)]
        if self.access.is_empty() {
            return Ok("a".repeat(64));
        }
        let name = format!("verk-{id}-{version}.json");
        if let Some(file_id) = self.unique_file(&name).await? {
            let body: serde_json::Value = self.download(&file_id).await?;
            if body["installationId"] != id
                || body["keyVersion"] != version
                || body["formatVersion"] != 1
            {
                return Err(drive_error(()));
            }
            return body["workspaceKey"]
                .as_str()
                .filter(|v| v.len() >= 40)
                .map(str::to_owned)
                .ok_or_else(|| drive_error(()));
        }
        let Some(key) = missing else {
            return Err(DomainError::Unavailable(
                "Workspace key missing. Import a recovery key from an unlocked device.".into(),
            ));
        };
        let data = json!({"formatVersion":1,"keyVersion":version,"workspaceKey":key,"installationId":id,"createdAt":now_ms()});
        self.create_file(&name, &data.to_string()).await?;
        let written = self
            .unique_file(&name)
            .await?
            .ok_or_else(|| drive_error(()))?;
        if self.download::<serde_json::Value>(&written).await? != data {
            return Err(drive_error(()));
        }
        Ok(key)
    }

    #[cfg(test)]
    pub(crate) async fn profile<T: DeserializeOwned>(&self) -> DomainResult<Option<T>> {
        let files = self.profile_files().await?;
        if files.len() > 1 {
            return Err(drive_error(()));
        }
        match files.first() {
            Some((id, _)) => Ok(Some(self.download(id).await?)),
            None => Ok(None),
        }
    }

    async fn read_named<T: DeserializeOwned>(&self, name: &str) -> DomainResult<Option<T>> {
        match self.unique_file(name).await? {
            Some(id) => Ok(Some(self.download(&id).await?)),
            None => Ok(None),
        }
    }

    pub(crate) async fn put_profile(&self, name: &str, data: &str) -> DomainResult<()> {
        if data.len() > 64 * 1024 {
            return Err(drive_error(()));
        }
        if let Some(id) = self.unique_file(name).await? {
            self.send(
                self.client
                    .patch(self.endpoint(&format!("/upload/drive/v3/files/{id}?uploadType=media")))
                    .header("Content-Type", "application/json")
                    .body(data.to_owned()),
            )
            .await?;
        } else {
            self.create_file(name, data).await?;
        }
        // Concurrent creates can leave duplicate names. Never select one arbitrarily.
        let written: serde_json::Value = self
            .read_named(name)
            .await?
            .ok_or_else(|| drive_error(()))?;
        if written != serde_json::from_str::<serde_json::Value>(data).map_err(drive_error)? {
            return Err(drive_error(()));
        }
        Ok(())
    }

    pub(crate) async fn remove_connection_file(&self, id: &str) -> DomainResult<()> {
        self.send(
            self.client
                .delete(self.endpoint(&format!("/drive/v3/files/{id}"))),
        )
        .await?;
        Ok(())
    }
}
