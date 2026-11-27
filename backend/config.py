"""
Pydantic-based application settings loaded from .env file.
"""

from pydantic_settings import BaseSettings
from typing import Optional


class Settings(BaseSettings):
    """Application configuration — loaded from environment variables / .env file."""

    # HubSpot
    HUBSPOT_ACCESS_TOKEN: str

    # Zoho Books OAuth2
    ZOHO_CLIENT_ID: str
    ZOHO_CLIENT_SECRET: str
    ZOHO_REFRESH_TOKEN: str
    ZOHO_ORG_ID: str
    ZOHO_REGION: str = "com"  # e.g. "com", "in", "eu", "com.au"

    # Database
    DATABASE_URL: str = "sqlite:///./integration.db"

    # Derived
    @property
    def zoho_api_base(self) -> str:
        return f"https://www.zohoapis.{self.ZOHO_REGION}/books/v3"

    @property
    def zoho_accounts_url(self) -> str:
        return f"https://accounts.zoho.{self.ZOHO_REGION}/oauth/v2/token"

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
