//! Desktop authorization precedes database access. No token is sent to React.
use openidconnect::{
    AuthorizationCode, ClientId, ClientSecret, IssuerUrl, Nonce, OAuth2TokenResponse,
    PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, TokenResponse,
    core::{CoreClient, CoreProviderMetadata},
};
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
            access: String::new(),
            expires: now_ms() + 300_000,
        }
    }

    pub fn valid(&self) -> bool {
        now_ms() < self.expires
    }
    pub async fn key(&self, id: &str, version: i32, create: bool) -> DomainResult<String> {
        #[cfg(test)]
        if self.access.is_empty() {
            return Ok("a".repeat(64));
        }
        if !self.valid() {
            return Err(oauth_error(()));
        }
        if !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
            return Err(drive_error(()));
        }
        let name = format!("verk-{id}-{version}.json");
        let url = "https://www.googleapis.com/drive/v3/files";
        let query = format!("name = '{name}' and trashed = false");
        let list = self
            .client
            .get(url)
            .bearer_auth(&self.access)
            .query(&[
                ("q", query.as_str()),
                ("spaces", "appDataFolder"),
                ("fields", "files(id)"),
            ])
            .send()
            .await
            .map_err(drive_error)?
            .error_for_status()
            .map_err(drive_error)?
            .json::<serde_json::Value>()
            .await
            .map_err(drive_error)?;
        let files = list["files"].as_array().ok_or_else(|| drive_error(()))?;
        if files.len() > 1 {
            return Err(drive_error(()));
        }
        if let Some(file) = files.first() {
            let file_id = file["id"].as_str().ok_or_else(|| drive_error(()))?;
            let body = self
                .client
                .get(format!("{url}/{file_id}?alt=media"))
                .bearer_auth(&self.access)
                .send()
                .await
                .map_err(drive_error)?
                .error_for_status()
                .map_err(drive_error)?
                .json::<serde_json::Value>()
                .await
                .map_err(drive_error)?;
            if body["installationId"] != id || body["keyVersion"] != version {
                return Err(drive_error(()));
            }
            return body["workspaceKey"]
                .as_str()
                .filter(|v| v.len() >= 40)
                .map(str::to_owned)
                .ok_or_else(|| drive_error(()));
        }
        if !create {
            return Err(DomainError::Unavailable(
                "Workspace key missing. Import a recovery key from an unlocked device.".into(),
            ));
        }
        let key = random_token(32);
        let boundary = random_token(24);
        let metadata = json!({"name":name,"parents":["appDataFolder"]});
        let data = json!({"formatVersion":1,"keyVersion":version,"workspaceKey":key,"installationId":id,"createdAt":now_ms()});
        let body = format!(
            "--{boundary}\r\nContent-Type: application/json\r\n\r\n{metadata}\r\n--{boundary}\r\nContent-Type: application/json\r\n\r\n{data}\r\n--{boundary}--\r\n"
        );
        self.client
            .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
            .bearer_auth(&self.access)
            .header(
                "Content-Type",
                format!("multipart/related; boundary={boundary}"),
            )
            .body(body)
            .send()
            .await
            .map_err(drive_error)?
            .error_for_status()
            .map_err(drive_error)?;
        Ok(key)
    }
}
