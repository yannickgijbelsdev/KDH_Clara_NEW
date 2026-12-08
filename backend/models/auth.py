"""Authentication and user models."""
from pydantic import BaseModel, EmailStr, ConfigDict
from typing import Optional


class TeamCreate(BaseModel):
    name: str


class TeamResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    name: str
    created_at: str


class UserCreate(BaseModel):
    email: EmailStr
    password: str
    name: str
    team_name: Optional[str] = None


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class UserResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    email: str
    name: str
    role: str
    team_id: Optional[str] = None
    created_at: str
    avatar: Optional[dict] = None
    is_network_admin: bool = False
    is_primary_network_admin: bool = False
    is_system_admin: bool = False
    network_permissions: Optional[dict] = None
    # Filled in on a site: the account-wide role and the other sites someone works on.
    global_role: Optional[str] = None
    other_sites: Optional[list] = None


class UserWithTeamResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    email: str
    name: str
    role: str
    team_id: Optional[str] = None
    team_name: Optional[str] = None
    created_at: str
    avatar: Optional[dict] = None
    preferences: Optional[dict] = None
    is_network_admin: bool = False
    is_primary_network_admin: bool = False
    is_system_admin: bool = False
    totp_enabled: bool = False
    totp_skip_count: int = 0


class TokenResponse(BaseModel):
    token: str
    user: UserWithTeamResponse
    expires_at: Optional[float] = None  # Unix timestamp when session expires


class InviteUserRequest(BaseModel):
    email: EmailStr
    name: str
    role: str = "editor"


class UpdateUserRoleRequest(BaseModel):
    role: str
