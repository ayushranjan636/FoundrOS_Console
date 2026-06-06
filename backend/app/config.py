from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "sqlite:///./data/FoundrOS.db"
    jwt_secret: str = "local-dev-secret-change-in-production"
    jwt_expire_hours: int = 168
    cors_origins: str = "http://localhost:5173"
    generated_dir: str = "./data/generated"
    uploads_dir: str = "./data/uploads"
    openai_api_key: str = ""
    anthropic_api_key: str = ""
    gemini_api_key: str = ""
    sarvam_api_key: str = ""
    deepgram_api_key: str = ""
    xai_api_key: str = ""
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/api/v1/integrations/google/callback"
    google_auth_redirect_uri: str = "http://localhost:8000/api/v1/auth/google/callback"
    frontend_url: str = "http://localhost:5173"
    # Public API URL for OAuth redirect URIs (set to https://api.yourdomain.com in production)
    api_public_url: str = "http://localhost:8000"

    # Integration OAuth — add credentials from each provider's developer console
    microsoft_client_id: str = ""
    microsoft_client_secret: str = ""
    slack_client_id: str = ""
    slack_client_secret: str = ""
    notion_client_id: str = ""
    notion_client_secret: str = ""
    linkedin_client_id: str = ""
    linkedin_client_secret: str = ""
    meta_app_id: str = ""
    meta_app_secret: str = ""
    stripe_client_id: str = ""
    stripe_client_secret: str = ""
    zoho_client_id: str = ""
    zoho_client_secret: str = ""
    # Zoho datacenter: https://accounts.zoho.in (India) or https://accounts.zoho.com (US/EU)
    zoho_accounts_domain: str = "https://accounts.zoho.in"
    serper_api_key: str = ""
    hubspot_client_id: str = ""
    hubspot_client_secret: str = ""
    twitter_client_id: str = ""
    twitter_client_secret: str = ""

    # Optional plugins (plug in/out without code changes)
    external_meeting_enabled: bool = True
    meet_bot_headless: bool = True
    meet_bot_display_name: str = "Maya (FoundrOS AI)"

    class Config:
        env_file = ".env"
        extra = "ignore"

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
